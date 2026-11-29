package com.nova.assistant;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.database.Cursor;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import org.json.JSONObject;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.util.Arrays;
import java.io.InputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

@CapacitorPlugin(name = "NovaOfflineAI")
public class NovaOfflineAIPlugin extends Plugin {

    private static final ExecutorService executor =
        Executors.newSingleThreadExecutor();
    private final AtomicLong generationVersion = new AtomicLong(0);

    private static final String PREFS = "nova_offline_ai";
    private static final String MODEL_KEY = "model_path";
    private static final long MAX_MODEL_BYTES = 4L * 1024L * 1024L * 1024L;
    private static final long MIN_FREE_BYTES = 64L * 1024L * 1024L;

    @PluginMethod
    public void pickModel(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        startActivityForResult(call, intent, "modelPickerResult");
    }

    @ActivityCallback
    private void modelPickerResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        if (result.getResultCode() != Activity.RESULT_OK ||
            result.getData() == null ||
            result.getData().getData() == null) {
            call.reject("Model selection cancelled.");
            return;
        }

        Uri uri = result.getData().getData();

        if (NovaLlamaNative.isLoaded() && NovaLlamaNative.nativeIsModelLoaded()) {
            call.reject("Unload the current Dhīr model before importing a replacement.");
            return;
        }

        executor.execute(() -> {
            File temporary = null;
            try {
                String name = getDisplayName(uri);
                if (name == null ||
                    !name.toLowerCase(java.util.Locale.ROOT).endsWith(".gguf")) {
                    call.reject("Please select a GGUF model file.");
                    return;
                }

                File directory = new File(getContext().getFilesDir(), "dhir");
                if (!directory.exists() && !directory.mkdirs()) {
                    call.reject("Could not create model storage.");
                    return;
                }

                File destination = new File(directory, "dhir-model.gguf");
                File backup = new File(directory, "dhir-model.gguf.bak");
                temporary = new File(directory, "dhir-model.gguf.tmp");
                if (!destination.exists() && backup.exists()) backup.renameTo(destination);
                long copied = 0;

                try (
                    InputStream input = getContext().getContentResolver().openInputStream(uri);
                    FileOutputStream output = new FileOutputStream(temporary)
                ) {
                    if (input == null) throw new Exception("Cannot read selected file.");

                    byte[] buffer = new byte[65536];
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        output.write(buffer, 0, count);
                        copied += count;
                        if (copied > MAX_MODEL_BYTES) {
                            throw new Exception("GGUF model exceeds the 4 GB import limit.");
                        }
                        if (directory.getUsableSpace() < MIN_FREE_BYTES) {
                            throw new Exception("Not enough free storage to finish importing this model.");
                        }
                    }
                    output.flush();
                    output.getFD().sync();
                }

                if (copied < 4) throw new Exception("Selected model is empty or invalid.");
                try (FileInputStream check = new FileInputStream(temporary)) {
                    byte[] magic = new byte[4];
                    if (check.read(magic) != 4 || !Arrays.equals(magic, new byte[] {'G', 'G', 'U', 'F'})) {
                        throw new Exception("The selected file does not have a valid GGUF header.");
                    }
                }

                if (backup.exists() && !backup.delete()) {
                    throw new Exception("Could not clear the previous model backup.");
                }
                boolean hadPrevious = destination.exists();
                if (hadPrevious && !destination.renameTo(backup)) {
                    throw new Exception("Could not safely back up the previous model.");
                }
                if (!temporary.renameTo(destination)) {
                    if (hadPrevious) backup.renameTo(destination);
                    throw new Exception("Could not safely replace the model file.");
                }
                if (backup.exists()) backup.delete();

                getContext()
                    .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(MODEL_KEY, destination.getAbsolutePath())
                    .apply();

                JSObject response = new JSObject();
                response.put("success", true);
                response.put("name", name);
                response.put("sizeBytes", copied);
                call.resolve(response);

            } catch (Exception error) {
                if (temporary != null) temporary.delete();
                call.reject("Model import failed: " + error.getMessage());
            }
        });
    }

    private String getDisplayName(Uri uri) {
        try (
            Cursor cursor = getContext()
                .getContentResolver()
                .query(uri, null, null, null, null)
        ) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) {}
        return null;
    }

    @PluginMethod
    public void loadModel(PluginCall call) {
        if (!NovaLlamaNative.isLoaded()) {
            call.reject("NOVA native library is unavailable.");
            return;
        }

        String path = getContext()
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(MODEL_KEY, null);

        if (path == null || !new File(path).exists()) {
            call.reject("Select a GGUF model first.");
            return;
        }

        executor.execute(() -> {
            try {
                String result = NovaLlamaNative.nativeLoadModel(path);
                if (!"OK".equals(result)) {
                    call.reject(result.startsWith("NOVA_ERROR: ")
                        ? result.substring("NOVA_ERROR: ".length())
                        : result);
                    return;
                }

                JSObject response = new JSObject();
                response.put("loaded", true);
                response.put("message", "Dhīr model loaded.");
                call.resolve(response);

            } catch (Exception error) {
                call.reject("Dhīr loading failed: " + error.getMessage());
            }
        });
    }

    @PluginMethod
    public void generate(PluginCall call) {
        if (!NovaLlamaNative.isLoaded()) {
            call.reject("NOVA native library is unavailable.");
            return;
        }

        JSArray messages = call.getArray("messages");
        if (messages == null || messages.length() == 0) {
            call.reject("Add a message before starting an offline chat.");
            return;
        }

        final String[] roles = new String[messages.length()];
        final String[] contents = new String[messages.length()];

        try {
            for (int i = 0; i < messages.length(); i++) {
                JSONObject message = messages.getJSONObject(i);
                if (message == null) {
                    call.reject("A conversation message is invalid.");
                    return;
                }
                roles[i] = message.getString("role");
                contents[i] = message.getString("content");
            }
        } catch (Exception error) {
            call.reject("Could not read the offline conversation: " + error.getMessage());
            return;
        }

        Integer requestedTokens = call.getInt("maxTokens");
        final int maxTokens = requestedTokens == null ? 256 : requestedTokens;
        final long requestVersion = generationVersion.get();

        executor.execute(() -> {
            if (generationVersion.get() != requestVersion) {
                call.reject("Generation cancelled.");
                return;
            }
            try {
                NovaLlamaNative.nativeResetGenerationCancellation();
                if (generationVersion.get() != requestVersion) {
                    call.reject("Generation cancelled.");
                    return;
                }
                String reply = NovaLlamaNative.nativeGenerate(
                    roles,
                    contents,
                    maxTokens
                );

                if (generationVersion.get() != requestVersion) {
                    call.reject("Generation cancelled.");
                    return;
                }

                if (reply == null || reply.startsWith("NOVA_ERROR: ")) {
                    call.reject(reply == null
                        ? "Dhīr could not generate a reply."
                        : reply.substring("NOVA_ERROR: ".length()));
                    return;
                }

                JSObject response = new JSObject();
                response.put("reply", reply);
                response.put("model", "Dhīr 2B · Native offline");
                call.resolve(response);

            } catch (Exception error) {
                call.reject("Dhīr generation failed: " + error.getMessage());
            }
        });
    }

    @PluginMethod
    public void getNativeStatus(PluginCall call) {
        JSObject response = new JSObject();
        boolean libraryLoaded = NovaLlamaNative.isLoaded();
        boolean modelLoaded = libraryLoaded && NovaLlamaNative.nativeIsModelLoaded();

        String modelPath = getContext()
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(MODEL_KEY, null);

        File modelFile = modelPath == null ? null : new File(modelPath);
        boolean modelImported = modelFile != null &&
            modelFile.exists() && modelFile.length() > 0;

        response.put("nativeLibraryLoaded", libraryLoaded);
        response.put("modelLoaded", modelLoaded);
        response.put("modelImported", modelImported);
        response.put("modelSizeBytes", modelImported ? modelFile.length() : 0);
        response.put(
            "buildInfo",
            libraryLoaded
                ? NovaLlamaNative.nativeGetBuildInfo()
                : "Native library is not loaded."
        );
        call.resolve(response);
    }

    @PluginMethod
    public void cancelGeneration(PluginCall call) {
        generationVersion.incrementAndGet();
        if (NovaLlamaNative.isLoaded()) {
            NovaLlamaNative.nativeCancelGeneration();
        }
        call.resolve();
    }

    @PluginMethod
    public void unloadModel(PluginCall call) {
        if (NovaLlamaNative.isLoaded()) {
            executor.execute(() -> {
                NovaLlamaNative.nativeUnloadModel();
                call.resolve();
            });
        } else {
            call.resolve();
        }
    }
}
