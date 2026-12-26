package com.nova.assistant;

import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.util.Base64;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.util.UUID;

/** Native WAV playback for Fish Audio output; avoids WebView blob/media decoder issues. */
@CapacitorPlugin(name = "NovaAudio")
public class NovaAudioPlugin extends Plugin {
    private MediaPlayer player;
    private File activeFile;
    private PluginCall activeCall;

    @PluginMethod
    public synchronized void playMp3(PluginCall call) {
        String encoded = call.getString("data", "");
        if (encoded == null || encoded.isEmpty() || encoded.length() > 8 * 1024 * 1024) {
            call.reject("Fish Audio returned empty or oversized audio data.");
            return;
        }
        stopCurrent("Playback replaced by a newer audio request.");
        byte[] bytes;
        try {
            bytes = Base64.decode(encoded, Base64.DEFAULT);
        } catch (IllegalArgumentException error) {
            call.reject("Fish Audio audio data could not be decoded.");
            return;
        }
        boolean isWave = bytes.length >= 44 &&
            bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F' &&
            bytes[8] == 'W' && bytes[9] == 'A' && bytes[10] == 'V' && bytes[11] == 'E';
        if (!isWave || bytes.length > 6 * 1024 * 1024) {
            call.reject("Fish Audio returned an invalid WAV audio file.");
            return;
        }

        try {
            File directory = new File(getContext().getCacheDir(), "nova-audio");
            if (!directory.exists() && !directory.mkdirs()) {
                call.reject("Could not prepare native audio playback.");
                return;
            }
            activeFile = new File(directory, "fish-" + UUID.randomUUID() + ".wav");
            try (FileOutputStream output = new FileOutputStream(activeFile)) {
                output.write(bytes);
                output.flush();
            }

            activeCall = call;
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build());
            player.setDataSource(activeFile.getAbsolutePath());
            player.setOnPreparedListener(media -> {
                try {
                    media.start();
                } catch (Exception error) {
                    finishWithError("Android could not start Fish Audio playback.");
                }
            });
            player.setOnCompletionListener(media -> finishSuccessfully());
            player.setOnErrorListener((media, what, extra) -> {
                finishWithError("Android could not decode or play the Fish Audio WAV ("
                    + what + "/" + extra + ").");
                return true;
            });
            player.prepareAsync();
        } catch (Exception error) {
            finishWithError("Could not start native Fish Audio playback: " + error.getMessage());
        }
    }

    @PluginMethod
    public synchronized void stop(PluginCall call) {
        stopCurrent("Speech stopped.");
        call.resolve();
    }

    private synchronized void finishSuccessfully() {
        PluginCall call = activeCall;
        releasePlayer();
        activeCall = null;
        if (call != null) call.resolve();
    }

    private synchronized void finishWithError(String message) {
        PluginCall call = activeCall;
        releasePlayer();
        activeCall = null;
        if (call != null) call.reject(message);
    }

    private synchronized void stopCurrent(String reason) {
        PluginCall call = activeCall;
        releasePlayer();
        activeCall = null;
        if (call != null) call.reject(reason);
    }

    private void releasePlayer() {
        if (player != null) {
            try { player.setOnCompletionListener(null); } catch (Exception ignored) {}
            try { player.setOnErrorListener(null); } catch (Exception ignored) {}
            try { player.stop(); } catch (Exception ignored) {}
            try { player.reset(); } catch (Exception ignored) {}
            try { player.release(); } catch (Exception ignored) {}
            player = null;
        }
        if (activeFile != null) {
            try { activeFile.delete(); } catch (Exception ignored) {}
            activeFile = null;
        }
    }

    @Override
    protected synchronized void handleOnDestroy() {
        stopCurrent("NOVA audio playback ended.");
        super.handleOnDestroy();
    }
}
