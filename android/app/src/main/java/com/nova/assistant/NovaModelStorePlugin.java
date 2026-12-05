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
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.UUID;

@CapacitorPlugin(name = "NovaModelStore")
public class NovaModelStorePlugin extends Plugin {
    private static final long MAX_MODEL_BYTES = 12L * 1024L * 1024L * 1024L;
    private static final long STORAGE_RESERVE_BYTES = 100L * 1024L * 1024L;
    private static final long MAX_RECOMMENDED_MODEL_BYTES = 2L * 1024L * 1024L * 1024L;
    private static final String RECOMMENDED_MODEL_REVISION =
            "dd26da440ef0330c47919d1ecae0966d24022222";
    private static final String RECOMMENDED_MODEL_SHA256 =
            "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e";
    private static final String RECOMMENDED_MODEL_URL =
            "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/" +
            RECOMMENDED_MODEL_REVISION + "/qwen2.5-1.5b-instruct-q4_k_m.gguf";
    private static final String RECOMMENDED_MODEL_NAME = "Qwen2.5-1.5B-Instruct Q4_K_M";
    private static final ExecutorService DOWNLOAD_EXECUTOR = Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelDownload = new AtomicBoolean(false);
    private final AtomicBoolean downloadActive = new AtomicBoolean(false);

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
        result.put("runtimeAvailable", NativeLlamaRuntime.isAvailable());
        result.put("runtime", NativeLlamaRuntime.isAvailable() ? "llama.cpp" : "not_installed");
        result.put("message", NativeLlamaRuntime.isAvailable() ? "Model storage and llama.cpp inference runtime are ready." : "Model storage is ready. Native inference libraries are not packaged in this build.");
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
                SharedPreferences metadata = getContext().getSharedPreferences("nova_model_store", 0);
                String sha256 = metadata.getString(file.getName() + ".sha256", null);
                String source = metadata.getString(file.getName() + ".source", null);
                String revision = metadata.getString(file.getName() + ".revision", null);
                String license = metadata.getString(file.getName() + ".license", null);
                if (sha256 != null) model.put("sha256", sha256);
                if (source != null) model.put("source", source);
                if (revision != null) model.put("revision", revision);
                if (license != null) model.put("license", license);
                if (metadata.contains(file.getName() + ".sourceChecksumVerified")) {
                    model.put("sourceChecksumVerified", metadata.getBoolean(file.getName() + ".sourceChecksumVerified", false));
                }
                if (metadata.contains(file.getName() + ".publisherSignatureVerified")) {
                    model.put("publisherSignatureVerified", metadata.getBoolean(file.getName() + ".publisherSignatureVerified", false));
                }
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
            SharedPreferences.Editor metadata = getContext().getSharedPreferences("nova_model_store", 0).edit();
            metadata.putString(id, originalName);
            metadata.putString(id + ".sha256", hash.toString());
            metadata.putBoolean(id + ".sourceChecksumVerified", false);
            metadata.putBoolean(id + ".publisherSignatureVerified", false);
            metadata.apply();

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
    public void downloadRecommendedModel(PluginCall call) {
        if (!downloadActive.compareAndSet(false, true)) {
            call.reject("A model download is already running.");
            return;
        }
        cancelDownload.set(false);
        call.setKeepAlive(true);
        DOWNLOAD_EXECUTOR.execute(() -> {
            File temporary = null;
            try {
                File directory = modelDirectory();
                if (!directory.exists() && !directory.mkdirs()) throw new IllegalStateException("Could not prepare private model storage.");
                StatFs stats = new StatFs(directory.getAbsolutePath());
                long available = stats.getAvailableBytes();
                if (available <= STORAGE_RESERVE_BYTES + 800L * 1024L * 1024L) {
                    throw new IllegalStateException("Not enough free storage. Keep at least 100 MB free after downloading the model.");
                }
                temporary = new File(directory, "nova-qwen-download.partial");
                if (!temporary.exists() && !temporary.createNewFile()) throw new IllegalStateException("Could not prepare a resumable download file.");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long downloaded = temporary.isFile() ? temporary.length() : 0L;
                if (downloaded > MAX_RECOMMENDED_MODEL_BYTES || downloaded + STORAGE_RESERVE_BYTES > available) {
                    if (!temporary.delete()) throw new IllegalStateException("Could not clear an oversized partial download.");
                    downloaded = 0L;
                }
                String preferenceKey = "recommended_download_etag";
                SharedPreferences preferences = getContext().getSharedPreferences("nova_model_store", 0);
                String previousEtag = preferences.getString(preferenceKey, null);
                byte[] buffer = new byte[128 * 1024];
                HttpURLConnection connection = openModelConnection(RECOMMENDED_MODEL_URL, downloaded, previousEtag);
                long total = -1L;
                try {
                    int responseCode = connection.getResponseCode();
                    if (downloaded > 0 && responseCode == 200) {
                        // The host ignored Range or the validator changed. Start cleanly.
                        downloaded = 0L;
                        previousEtag = null;
                    } else if (downloaded > 0 && responseCode != 206) {
                        throw new IllegalStateException("The model host could not resume this download (HTTP " + responseCode + ").");
                    } else if (downloaded == 0 && responseCode != 200) {
                        throw new IllegalStateException("Model host returned HTTP " + responseCode + ".");
                    }
                    String etag = connection.getHeaderField("ETag");
                    if (etag != null && !etag.isEmpty()) preferences.edit().putString(preferenceKey, etag).apply();
                    long remaining = connection.getContentLengthLong();
                    total = remaining > 0 ? downloaded + remaining : -1L;
                    if (total > MAX_RECOMMENDED_MODEL_BYTES || (total > 0 && total + STORAGE_RESERVE_BYTES > available)) {
                        throw new IllegalStateException("The model is larger than the safe download limit or available storage.");
                    }
                    if (downloaded > 0) {
                        String contentRange = connection.getHeaderField("Content-Range");
                        if (contentRange == null || !contentRange.startsWith("bytes " + downloaded + "-")) {
                            throw new IllegalStateException("The model host returned an invalid resume range.");
                        }
                    }
                    // Rebuild the digest from the retained prefix before appending.
                    try (InputStream prefix = new FileInputStream(temporary)) {
                        int count;
                        while (downloaded > 0 && (count = prefix.read(buffer)) != -1) digest.update(buffer, 0, count);
                    }
                    long startedAt = android.os.SystemClock.elapsedRealtime();
                    long lastProgressAt = startedAt;
                    long lastProgressBytes = downloaded;
                    try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(temporary, downloaded > 0)) {
                        int count;
                        while ((count = input.read(buffer)) != -1) {
                            if (cancelDownload.get()) throw new DownloadCancelledException();
                            downloaded += count;
                            if (downloaded > MAX_RECOMMENDED_MODEL_BYTES || downloaded + STORAGE_RESERVE_BYTES > available) {
                                throw new IllegalStateException("Download exceeded the safe storage limit.");
                            }
                            digest.update(buffer, 0, count);
                            output.write(buffer, 0, count);
                            long now = android.os.SystemClock.elapsedRealtime();
                            if (now - lastProgressAt >= 500 || (total > 0 && downloaded >= total)) {
                                double speed = (downloaded - lastProgressBytes) * 1000.0 / Math.max(1L, now - lastProgressAt);
                                JSObject progress = new JSObject();
                                progress.put("downloadedBytes", downloaded);
                                progress.put("totalBytes", total);
                                progress.put("percent", total > 0 ? Math.min(100, downloaded * 100.0 / total) : 0);
                                progress.put("bytesPerSecond", speed);
                                progress.put("remainingSeconds", total > downloaded && speed > 0 ? (total - downloaded) / speed : -1);
                                notifyListeners("modelDownloadProgress", progress);
                                lastProgressAt = now;
                                lastProgressBytes = downloaded;
                            }
                        }
                        output.getFD().sync();
                    }
                } finally {
                    connection.disconnect();
                }
                if (cancelDownload.get()) throw new DownloadCancelledException();
                if (downloaded < 500L * 1024L * 1024L) throw new IllegalStateException("Downloaded file is unexpectedly small; refusing to install it.");
                byte[] magic = new byte[4];
                try (FileInputStream verifyInput = new FileInputStream(temporary)) {
                    if (verifyInput.read(magic) != 4 || magic[0] != 'G' || magic[1] != 'G' || magic[2] != 'U' || magic[3] != 'F') {
                        throw new IllegalStateException("Downloaded file does not have a valid GGUF header.");
                    }
                }
                StringBuilder hash = new StringBuilder();
                for (byte value : digest.digest()) hash.append(String.format(Locale.ROOT, "%02x", value));
                String actualSha256 = hash.toString();
                if (!RECOMMENDED_MODEL_SHA256.equalsIgnoreCase(actualSha256)) {
                    if (!temporary.delete()) {
                        throw new IllegalStateException("Model checksum mismatch; could not remove the rejected partial download.");
                    }
                    temporary = null;
                    preferences.edit().remove(preferenceKey).apply();
                    throw new IllegalStateException("Downloaded model failed the pinned Hugging Face SHA-256 check and was discarded.");
                }
                String id = "nova-" + UUID.randomUUID().toString() + ".gguf";
                File destination = new File(directory, id);
                if (!temporary.renameTo(destination)) throw new IllegalStateException("Could not finish installing the downloaded model.");
                temporary = null;
                preferences.edit().remove(preferenceKey).apply();
                SharedPreferences.Editor modelMetadata = preferences.edit();
                modelMetadata.putString(id, RECOMMENDED_MODEL_NAME + ".gguf");
                modelMetadata.putString(id + ".sha256", actualSha256);
                modelMetadata.putString(id + ".source", "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF");
                modelMetadata.putString(id + ".revision", RECOMMENDED_MODEL_REVISION);
                modelMetadata.putString(id + ".license", "Apache-2.0");
                modelMetadata.putBoolean(id + ".sourceChecksumVerified", true);
                modelMetadata.putBoolean(id + ".publisherSignatureVerified", false);
                modelMetadata.apply();
                JSObject model = new JSObject();
                model.put("id", id);
                model.put("name", RECOMMENDED_MODEL_NAME + ".gguf");
                model.put("sizeBytes", downloaded);
                model.put("sha256", actualSha256);
                model.put("source", "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF");
                model.put("revision", RECOMMENDED_MODEL_REVISION);
                model.put("license", "Apache-2.0");
                model.put("sourceChecksumVerified", true);
                model.put("publisherSignatureVerified", false);
                JSObject result = new JSObject();
                result.put("cancelled", false);
                result.put("model", model);
                call.resolve(result);
            } catch (DownloadCancelledException cancelled) {
                JSObject result = new JSObject();
                result.put("cancelled", true);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Model download failed: " + error.getMessage(), error);
            } finally {
                // Keep the .partial file after interruption so the next attempt can resume it.
                downloadActive.set(false);
                JSObject finished = new JSObject();
                finished.put("active", false);
                notifyListeners("modelDownloadFinished", finished);
            }
        });
    }

    @PluginMethod
    public void cancelModelDownload(PluginCall call) {
        cancelDownload.set(true);
        JSObject result = new JSObject();
        result.put("cancelling", downloadActive.get());
        call.resolve(result);
    }

    private HttpURLConnection openModelConnection(String initialUrl, long resumeOffset, String etag) throws Exception {
        URL current = new URL(initialUrl);
        for (int redirects = 0; redirects <= 5; redirects++) {
            if (!"https".equalsIgnoreCase(current.getProtocol()) || !isTrustedModelHost(current.getHost())) {
                throw new IllegalStateException("Model download redirected to an untrusted host.");
            }
            HttpURLConnection connection = (HttpURLConnection) current.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(30000);
            connection.setRequestProperty("User-Agent", "NOVA-Android/1.0");
            if (resumeOffset > 0) {
                connection.setRequestProperty("Range", "bytes=" + resumeOffset + "-");
                if (etag != null && !etag.isEmpty()) connection.setRequestProperty("If-Range", etag);
            }
            int status = connection.getResponseCode();
            if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (location == null || redirects == 5) throw new IllegalStateException("Model host returned an invalid redirect.");
                current = new URL(current, location);
                continue;
            }
            return connection;
        }
        throw new IllegalStateException("Too many model download redirects.");
    }

    private boolean isTrustedModelHost(String host) {
        String normalized = host == null ? "" : host.toLowerCase(Locale.ROOT);
        return normalized.equals("huggingface.co") || normalized.endsWith(".huggingface.co") ||
                normalized.equals("hf.co") || normalized.endsWith(".hf.co");
    }

    private static final class DownloadCancelledException extends Exception {
        private static final long serialVersionUID = 1L;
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
            SharedPreferences.Editor metadata = getContext().getSharedPreferences("nova_model_store", 0).edit();
            metadata.remove(id);
            metadata.remove(id + ".sha256");
            metadata.remove(id + ".source");
            metadata.remove(id + ".revision");
            metadata.remove(id + ".license");
            metadata.remove(id + ".sourceChecksumVerified");
            metadata.remove(id + ".publisherSignatureVerified");
            metadata.apply();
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
