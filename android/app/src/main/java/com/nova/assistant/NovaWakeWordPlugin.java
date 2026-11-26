package com.nova.assistant;

import android.Manifest;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PermissionState;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PluginMethod;

import com.k2fsa.sherpa.onnx.*;

@CapacitorPlugin(
    name = "NovaWakeWord",
    permissions = {
        @Permission(
            alias = "microphone",
            strings = { Manifest.permission.RECORD_AUDIO }
        )
    }
)
public class NovaWakeWordPlugin extends Plugin {
    private static final int SAMPLE_RATE = 16000;
    private final Object lock = new Object();

    private volatile boolean running = false;
    private AudioRecord recorder;
    private KeywordSpotter spotter;
    private OnlineStream stream;
    private Thread worker;

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "permissionCallback");
            return;
        }
        startEngine(call);
    }

    @PermissionCallback
    private void permissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            startEngine(call);
        } else {
            call.reject("Microphone permission is required.");
        }
    }

    private void startEngine(PluginCall call) {
        synchronized (lock) {
            if (running) {
                call.resolve();
                return;
            }

            if (worker != null && worker.isAlive()) {
                call.reject("Wake-word engine is still stopping.");
                return;
            }

            try {
                String dir =
                    "kws/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01/";

                FeatureConfig feature = new FeatureConfig();
                feature.setSampleRate(SAMPLE_RATE);
                feature.setFeatureDim(80);
                feature.setDither(0.0f);

                OnlineTransducerModelConfig transducer =
                    new OnlineTransducerModelConfig();
                transducer.setEncoder(dir +
                    "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx");
                transducer.setDecoder(dir +
                    "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx");
                transducer.setJoiner(dir +
                    "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx");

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

                spotter = new KeywordSpotter(
                    getContext().getAssets(), config
                );
                stream = spotter.createStream("");

                int minimum = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );

                if (minimum <= 0) {
                    throw new IllegalStateException(
                        "Microphone buffer is unavailable."
                    );
                }

                recorder = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(minimum * 2, SAMPLE_RATE)
                );

                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    throw new IllegalStateException(
                        "Could not initialize microphone."
                    );
                }

                recorder.startRecording();
                running = true;

                worker = new Thread(this::processAudio, "NOVA-WakeWord");
                worker.start();

                JSObject result = new JSObject();
                result.put("active", true);
                result.put("engine", "Sherpa ONNX");
                call.resolve(result);

            } catch (Exception error) {
                running = false;
                releaseResources();
                call.reject("Wake-word startup failed: " +
                    error.getMessage(), error);
            }
        }
    }

    private void processAudio() {
        short[] buffer = new short[1600];
        long lastDetection = 0;

        try {
            while (running && recorder != null) {
                int count = recorder.read(
                    buffer, 0, buffer.length,
                    AudioRecord.READ_BLOCKING
                );

                if (count <= 0 || !running) continue;

                float[] samples = new float[count];
                for (int i = 0; i < count; i++) {
                    samples[i] = buffer[i] / 32768.0f;
                }

                stream.acceptWaveform(samples, SAMPLE_RATE);

                while (spotter.isReady(stream) && running) {
                    spotter.decode(stream);

                    String keyword =
                        spotter.getResult(stream).getKeyword();

                    if (keyword != null && !keyword.trim().isEmpty()) {
                        long now = System.currentTimeMillis();

                        if (now - lastDetection > 1800) {
                            lastDetection = now;

                            JSObject event = new JSObject();
                            event.put("keyword", "Hey NOVA");
                            event.put("timestamp", now);

                            notifyListeners("wakeWordDetected", event);
                        }

                        spotter.reset(stream);
                    }
                }
            }
        } catch (Exception error) {
            if (running) {
                JSObject event = new JSObject();
                event.put("message", error.getMessage());
                notifyListeners("wakeWordError", event);
            }
        } finally {
            running = false;
            releaseResources();

            synchronized (lock) {
                worker = null;
            }
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Thread currentWorker;
        AudioRecord currentRecorder;

        synchronized (lock) {
            running = false;
            currentWorker = worker;
            currentRecorder = recorder;
        }

        try {
            if (currentRecorder != null &&
                    currentRecorder.getRecordingState() ==
                    AudioRecord.RECORDSTATE_RECORDING) {
                currentRecorder.stop();
            }
        } catch (Exception ignored) {}

        if (currentWorker != null &&
                currentWorker != Thread.currentThread()) {
            try {
                currentWorker.join(3000);

                if (currentWorker.isAlive()) {
                    call.reject("Wake-word engine is still stopping.");
                    return;
                }
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                call.reject("Wake-word shutdown was interrupted.");
                return;
            }
        }

        call.resolve();
    }

    private void releaseResources() {
        try {
            if (recorder != null) {
                recorder.release();
                recorder = null;
            }
        } catch (Exception ignored) {}

        try {
            if (stream != null) {
                stream.release();
                stream = null;
            }
        } catch (Exception ignored) {}

        try {
            if (spotter != null) {
                spotter.release();
                spotter = null;
            }
        } catch (Exception ignored) {}
    }
}
