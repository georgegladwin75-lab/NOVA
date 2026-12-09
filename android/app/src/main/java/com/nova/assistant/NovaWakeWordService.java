package com.nova.assistant;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;

import com.k2fsa.sherpa.onnx.*;

public class NovaWakeWordService extends Service {
    public static final String ACTION_DETECTED = "com.nova.assistant.WAKE_WORD_DETECTED";
    public static final String ACTION_ERROR = "com.nova.assistant.WAKE_WORD_ERROR";
    public static final String EXTRA_ERROR = "error";
    public static final String EXTRA_KEYWORD = "keyword";
    private static final int NOTIF_ID = 4201;
    private static final String CHANNEL_ID = "nova_wakeword";
    private static final int SAMPLE_RATE = 16000;

    private volatile boolean running = false;
    private AudioRecord recorder;
    private KeywordSpotter spotter;
    private OnlineStream stream;
    private Thread worker;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (running) return START_STICKY;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, buildNotification("Listening for \\"Hey NOVA\\"..."), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } else {
                startForeground(NOTIF_ID, buildNotification("Listening for \\"Hey NOVA\\"..."));
            }
            startEngine();
        } catch (Exception e) {
            Intent error = new Intent(ACTION_ERROR);
            error.putExtra(EXTRA_ERROR, e.getMessage() == null
                ? "Android could not start the wake-word foreground service."
                : e.getMessage());
            sendBroadcast(error);
            stopSelf();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopEngine();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager m = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (m != null && m.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel c = new NotificationChannel(CHANNEL_ID, "NOVA wake word", NotificationManager.IMPORTANCE_LOW);
                m.createNotificationChannel(c);
            }
        }
    }

    private Notification buildNotification(String text) {
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("NOVA")
            .setContentText(text)
            .setContentIntent(pi)
            .setOngoing(true)
            .build();
    }

    private void startEngine() {
        try {
            String dir = "kws/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01/";

            FeatureConfig feature = new FeatureConfig();
            feature.setSampleRate(SAMPLE_RATE);
            feature.setFeatureDim(80);
            feature.setDither(0.0f);

            OnlineTransducerModelConfig transducer = new OnlineTransducerModelConfig();
            transducer.setEncoder(dir + "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx");
            transducer.setDecoder(dir + "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx");
            transducer.setJoiner(dir + "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx");

            OnlineModelConfig model = new OnlineModelConfig();
            model.setTransducer(transducer);
            model.setTokens(dir + "tokens.txt");
            model.setModelType("zipformer2");
            model.setProvider("cpu");
            model.setNumThreads(2);

            KeywordSpotterConfig config = new KeywordSpotterConfig();
            config.setFeatConfig(feature);
            config.setModelConfig(model);
            config.setKeywordsFile(dir + "hey_nova_keywords.txt");
            config.setKeywordsScore(1.5f);
            config.setKeywordsThreshold(0.25f);

            spotter = new KeywordSpotter(getAssets(), config);
            stream = spotter.createStream("");

            int minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            recorder = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(minimum * 2, SAMPLE_RATE));
            if (recorder.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("mic init failed");
            recorder.startRecording();
            running = true;

            worker = new Thread(this::processAudio, "NOVA-WakeWord-FG");
            worker.start();
        } catch (Exception e) {
            running = false;
            Intent error = new Intent(ACTION_ERROR);
            error.putExtra(EXTRA_ERROR, e.getMessage() == null ? "Wake-word engine could not start." : e.getMessage());
            sendBroadcast(error);
            stopSelf();
        }
    }

    private void processAudio() {
        short[] buffer = new short[1600];
        long lastDetection = 0;
        try {
            while (running && recorder != null) {
                int count = recorder.read(buffer, 0, buffer.length, AudioRecord.READ_BLOCKING);
                if (count <= 0 || !running) continue;
                float[] samples = new float[count];
                for (int i = 0; i < count; i++) samples[i] = buffer[i] / 32768.0f;
                stream.acceptWaveform(samples, SAMPLE_RATE);
                while (spotter.isReady(stream) && running) {
                    spotter.decode(stream);
                    String keyword = spotter.getResult(stream).getKeyword();
                    if (keyword != null && !keyword.trim().isEmpty()) {
                        long now = System.currentTimeMillis();
                        if (now - lastDetection > 1800) {
                            lastDetection = now;
                            Intent b = new Intent(ACTION_DETECTED);
                            b.putExtra(EXTRA_KEYWORD, "Hey NOVA");
                            sendBroadcast(b);
                            // Also launch the app.
                            Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
                            if (open != null) {
                                open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                                startActivity(open);
                            }
                        }
                        spotter.reset(stream);
                    }
                }
            }
        } catch (Exception e) {
            Intent error = new Intent(ACTION_ERROR);
            error.putExtra(EXTRA_ERROR, e.getMessage() == null
                ? "Wake-word audio processing stopped unexpectedly."
                : e.getMessage());
            sendBroadcast(error);
        } finally {
            running = false;
            releaseResources();
            stopForeground(true);
            stopSelf();
        }
    }

    private void stopEngine() {
        running = false;
        try { if (recorder != null && recorder.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) recorder.stop(); } catch (Exception ignored) {}
        if (worker != null) { try { worker.join(2000); } catch (InterruptedException ignored) {} }
        releaseResources();
    }

    private void releaseResources() {
        try { if (recorder != null) { recorder.release(); recorder = null; } } catch (Exception ignored) {}
        try { if (stream != null) { stream.release(); stream = null; } } catch (Exception ignored) {}
        try { if (spotter != null) { spotter.release(); spotter = null; } } catch (Exception ignored) {}
    }
}
