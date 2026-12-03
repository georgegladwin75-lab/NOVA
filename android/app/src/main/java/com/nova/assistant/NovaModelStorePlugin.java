package com.nova.assistant;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.StatFs;
import android.provider.OpenableColumns;
import android.content.SharedPreferences;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.UUID;

@CapacitorPlugin(name = "NovaModelStore")
public class NovaModelStorePlugin extends Plugin {
    private static final long MAX_MODEL_BYTES = 12L * 1024L * 1024L * 1024L;
    private static final long STORAGE_RESERVE_BYTES = 100L * 1024L * 1024L;

    private File modelDirectory() {
        return new File(getContext().getFilesDir(), "models");
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        File directory = modelDirectory();
        if (!directory.exists() && !directory.mkdirs()) {
            call.reject("Could not prepare private model storage.");
            return;
        }

        StatFs stats = new StatFs(directory.getAbsolutePath());
        JSObject result = new JSObject();
        result.put("storageAvailable", true);
        result.put("availableBytes", stats.getAvailableBytes());
        result.put("modelCount", countModels(directory));
        result.put("runtimeAvailable", false);
        result.put("runtime", "not_installed");
        result.put("message", "Model storage is ready. On-device inference runtime is not installed yet.");
        call.resolve(result);
    }

    @PluginMethod
    public void listModels(PluginCall call) {
        File directory = modelDirectory();
        if (!directory.exists() && !directory.mkdirs()) {
            call.reject("Could not prepare private model storage.");
            return;
        }

        JSArray models = new JSArray();
        File[] files = directory.listFiles();
        if (files != null) {
            for (File file : files) {
                if (!file.isFile() || !file.getName().toLowerCase(Locale.ROOT).endsWith(".gguf")) continue;
                JSObject model = new JSObject();
                model.put("id", file.getName());
                model.put("name", getStoredDisplayName(file.getName()));
                model.put("sizeBytes", file.length());
                model.put("modifiedAt", file.lastModified());
                models.put(model);
            }
        }

        JSObject result = new JSObject();
        result.put("models", models);
        call.resolve(result);
    }

    @PluginMethod
    public void importModel(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        startActivityForResult(call, intent, "importModelResult");
    }

    @ActivityCallback
    private void importModelResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != android.app.Activity.RESULT_OK ||
                result.getData() == null || result.getData().getData() == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }

        Uri uri = result.getData().getData();
        String originalName = queryDisplayName(uri);
        if (originalName == null || !originalName.toLowerCase(Locale.ROOT).endsWith(".gguf")) {
            call.reject("Choose a GGUF model file ending in .gguf.");
            return;
        }

        File directory = modelDirectory();
        if (!directory.exists() && !directory.mkdirs()) {
            call.reject("Could not prepare private model storage.");
            return;
        }

        File temporary = null;
        try {
            StatFs stats = new StatFs(directory.getAbsolutePath());
            long available = stats.getAvailableBytes();
            if (available <= STORAGE_RESERVE_BYTES) {
                call.reject("Not enough free storage to import a model.");
                return;
            }

            temporary = File.createTempFile("nova-import-", ".part", directory);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long copied = 0L;
            byte[] buffer = new byte[64 * 1024];

            try (InputStream input = getContext().getContentResolver().openInputStream(uri);
                 FileOutputStream output = new FileOutputStream(temporary)) {
                if (input == null) throw new IllegalStateException("Could not open the selected file.");
                int count;
                while ((count = input.read(buffer)) != -1) {
                    copied += count;
                    if (copied > MAX_MODEL_BYTES || copied > available - STORAGE_RESERVE_BYTES) {
                        throw new IllegalStateException("The model is larger than the available import limit.");
                    }
                    digest.update(buffer, 0, count);
                    output.write(buffer, 0, count);
                }
                output.getFD().sync();
            }

            if (copied == 0L) throw new IllegalStateException("The selected model file is empty.");

            String id = "nova-" + UUID.randomUUID().toString() + ".gguf";
            File destination = new File(directory, id);
            if (!temporary.renameTo(destination)) {
                throw new IllegalStateException("Could not finish saving the model.");
            }
            temporary = null;

            StringBuilder hash = new StringBuilder();
            for (byte value : digest.digest()) hash.append(String.format(Locale.ROOT, "%02x", value));
            getContext().getSharedPreferences("nova_model_store", 0)
                    .edit().putString(id, originalName).apply();

            JSObject model = new JSObject();
            model.put("id", id);
            model.put("name", originalName);
            model.put("sizeBytes", copied);
            model.put("sha256", hash.toString());
            JSObject response = new JSObject();
            response.put("cancelled", false);
            response.put("model", model);
            call.resolve(response);
        } catch (Exception error) {
            call.reject("Model import failed: " + error.getMessage(), error);
        } finally {
            if (temporary != null && temporary.exists()) temporary.delete();
        }
    }

    @PluginMethod
    public void deleteModel(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || !id.matches("^nova-[0-9a-fA-F-]{36}\\.gguf$")) {
            call.reject("That model identifier is not valid.");
            return;
        }

        try {
            File directory = modelDirectory().getCanonicalFile();
            File target = new File(directory, id).getCanonicalFile();
            if (!directory.equals(target.getParentFile()) || !target.isFile() || !target.delete()) {
                call.reject("Could not delete that model.");
                return;
            }
            getContext().getSharedPreferences("nova_model_store", 0).edit().remove(id).apply();
            JSObject result = new JSObject();
            result.put("deleted", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not delete that model.", error);
        }
    }

    private int countModels(File directory) {
        File[] files = directory.listFiles();
        if (files == null) return 0;
        int count = 0;
        for (File file : files) {
            if (file.isFile() && file.getName().toLowerCase(Locale.ROOT).endsWith(".gguf")) count++;
        }
        return count;
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri,
                new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private String getStoredDisplayName(String id) {
        SharedPreferences preferences = getContext().getSharedPreferences("nova_model_store", 0);
        return preferences.getString(id, "Imported GGUF model");
    }
}
