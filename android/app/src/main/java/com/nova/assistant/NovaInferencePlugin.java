package com.nova.assistant;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import android.os.Build;
import android.os.PowerManager;

@CapacitorPlugin(name = "NovaInference")
public class NovaInferencePlugin extends Plugin {
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final int DEFAULT_CONTEXT = 1024;
    private static final int MAX_CONTEXT = 4096;
    private static final int MAX_OUTPUT_TOKENS = 256;

    private volatile long activeHandle = 0L;
    private volatile String activeModelId = "";
    private volatile boolean destroyed = false;
    private final AtomicBoolean generationActive = new AtomicBoolean(false);
    // Serializes load, generate and unload reservations before they enter the
    // executor, preventing overlapping JS calls from queuing conflicting work.
    private final AtomicBoolean operationActive = new AtomicBoolean(false);

    @PluginMethod
    public void getRuntimeStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("runtimeAvailable", NativeLlamaRuntime.isAvailable());
        result.put("runtime", NativeLlamaRuntime.isAvailable() ? "llama.cpp" : "not_installed");
        result.put("modelLoaded", activeHandle != 0L);
        result.put("activeModelId", activeModelId);
        result.put("contextSize", DEFAULT_CONTEXT);
        result.put("maxContextSize", MAX_CONTEXT);
        int thermalStatus = getThermalStatus();
        result.put("thermalStatus", thermalStatus);
        result.put("thermalStatusName", thermalStatusName(thermalStatus));
        result.put("recommendedThreads", thermalStatus >= 3 ? 1 : 2);
        result.put("message", NativeLlamaRuntime.isAvailable()
                ? "Native runtime libraries are loaded. Load a GGUF model to begin local inference."
                : "Native inference libraries are not packaged in this app build.");
        call.resolve(result);
    }

    @PluginMethod
    public void loadModel(PluginCall call) {
        if (!NativeLlamaRuntime.isAvailable()) {
            call.reject("On-device inference is not included in this APK. Install a native-runtime-enabled build.");
            return;
        }
        String id = call.getString("id", "");
        if (id == null || !id.matches("^nova-[0-9a-fA-F-]{36}\\.gguf$")) {
            call.reject("Choose a valid model from NOVA's model library.");
            return;
        }
        int contextSize = call.getInt("contextSize", DEFAULT_CONTEXT);
        int threads = call.getInt("threads", 2);
        if (contextSize < 512 || contextSize > MAX_CONTEXT || threads < 1 || threads > 8) {
            call.reject("Context size or thread count is outside the safe range.");
            return;
        }

        File directory = new File(getContext().getFilesDir(), "models");
        boolean operationReserved = false;
        try {
            File canonicalDirectory = directory.getCanonicalFile();
            File model = new File(canonicalDirectory, id).getCanonicalFile();
            if (!canonicalDirectory.equals(model.getParentFile()) || !model.isFile() ||
                    !model.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".gguf")) {
                call.reject("The selected model is not available in NOVA's private model storage.");
                return;
            }
            if (model.length() < 1024L * 1024L) {
                call.reject("The selected model file is too small to be a valid model.");
                return;
            }
            try (java.io.FileInputStream input = new java.io.FileInputStream(model)) {
                byte[] magic = new byte[4];
                if (input.read(magic) != 4 || magic[0] != 'G' || magic[1] != 'G' || magic[2] != 'U' || magic[3] != 'F') {
                    call.reject("The selected file does not have a valid GGUF header.");
                    return;
                }
            }
            if (!operationActive.compareAndSet(false, true)) {
                call.reject("Another local model operation is already running.");
                return;
            }
            operationReserved = true;
            call.setKeepAlive(true);
            EXECUTOR.execute(() -> {
                long newHandle = 0L;
                try {
                    if (activeHandle != 0L) {
                        NativeLlamaRuntime.nativeUnload(activeHandle);
                        activeHandle = 0L;
                    }
                    newHandle = NativeLlamaRuntime.nativeLoad(model.getAbsolutePath(), contextSize, threads);
                    if (newHandle == 0L) throw new IllegalStateException("llama.cpp could not load this GGUF model.");
                    if (destroyed) {
                        NativeLlamaRuntime.nativeUnload(newHandle);
                        newHandle = 0L;
                        throw new IllegalStateException("The app screen closed while the model was loading.");
                    }
                    activeHandle = newHandle;
                    activeModelId = id;
                    JSObject result = new JSObject();
                    result.put("loaded", true);
                    result.put("modelId", id);
                    result.put("contextSize", contextSize);
                    result.put("threads", threads);
                    call.resolve(result);
                } catch (Exception error) {
                    if (newHandle != 0L) NativeLlamaRuntime.nativeUnload(newHandle);
                    call.reject("Could not load the on-device model: " + safeMessage(error));
                } finally {
                    operationActive.set(false);
                }
            });
        } catch (Exception error) {
            if (operationReserved) operationActive.set(false);
            call.reject("Could not access the selected model.");
        }
    }

    @PluginMethod
    public void generate(PluginCall call) {
        long handle = activeHandle;
        if (handle == 0L) {
            call.reject("Load a GGUF model before generating a response.");
            return;
        }
        String prompt = call.getString("prompt", "");
        int maxTokens = call.getInt("maxTokens", 256);
        if (prompt == null || prompt.trim().isEmpty() || prompt.length() > 24000) {
            call.reject("Enter a prompt between 1 and 24,000 characters.");
            return;
        }
        if (maxTokens < 1 || maxTokens > MAX_OUTPUT_TOKENS) {
            call.reject("Output limit must be between 1 and 256 tokens.");
            return;
        }
        int thermalStatus = getThermalStatus();
        if (thermalStatus >= 4) {
            call.reject("Phone temperature is too high for local AI generation. Stop using NOVA and let the phone cool before trying again.");
            return;
        }
        if (thermalStatus >= 3 && maxTokens > 96) maxTokens = 96;
        else if (thermalStatus >= 2 && maxTokens > 160) maxTokens = 160;
        final int safeMaxTokens = maxTokens;
        if (!operationActive.compareAndSet(false, true)) {
            call.reject("Another local model operation is already running.");
            return;
        }
        if (!generationActive.compareAndSet(false, true)) {
            operationActive.set(false);
            call.reject("A local generation is already running.");
            return;
        }
        NativeLlamaRuntime.nativeResetCancel(handle);
        call.setKeepAlive(true);
        EXECUTOR.execute(() -> {
            try {
                if (handle != activeHandle) throw new IllegalStateException("The active model changed.");
                String output = NativeLlamaRuntime.nativeGenerate(handle, prompt, safeMaxTokens);
                if (output == null) throw new IllegalStateException("The model could not process this prompt. Try a shorter prompt or a smaller context.");
                JSObject result = new JSObject();
                result.put("text", output);
                result.put("cancelled", output.isEmpty());
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Local generation failed: " + safeMessage(error));
            } finally {
                generationActive.set(false);
                operationActive.set(false);
            }
        });
    }

    @PluginMethod
    public void cancelGeneration(PluginCall call) {
        long handle = activeHandle;
        if (handle != 0L && generationActive.get()) NativeLlamaRuntime.nativeCancel(handle);
        JSObject result = new JSObject();
        result.put("cancelling", generationActive.get());
        call.resolve(result);
    }

    @PluginMethod
    public void unloadModel(PluginCall call) {
        if (!operationActive.compareAndSet(false, true)) {
            call.reject("Wait for the current local model operation to finish before unloading.");
            return;
        }
        long handle = activeHandle;
        activeHandle = 0L;
        activeModelId = "";
        if (handle != 0L && NativeLlamaRuntime.isAvailable()) {
            EXECUTOR.execute(() -> {
                try {
                    NativeLlamaRuntime.nativeUnload(handle);
                } finally {
                    operationActive.set(false);
                }
            });
        } else {
            operationActive.set(false);
        }
        JSObject result = new JSObject();
        result.put("unloaded", true);
        call.resolve(result);
    }

    private int getThermalStatus() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return 0;
        try {
            PowerManager powerManager = (PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
            return powerManager == null ? 0 : powerManager.getCurrentThermalStatus();
        } catch (Exception ignored) {
            return 0;
        }
    }

    private String thermalStatusName(int status) {
        switch (status) {
            case 1: return "light";
            case 2: return "moderate";
            case 3: return "severe";
            case 4: return "critical";
            case 5: return "emergency";
            case 6: return "shutdown";
            default: return "normal-or-unavailable";
        }
    }

    private String safeMessage(Exception error) {
        String message = error.getMessage();
        if (message == null || message.trim().isEmpty()) return "unknown native runtime error";
        return message.length() > 240 ? message.substring(0, 240) : message;
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        long handle = activeHandle;
        activeHandle = 0L;
        activeModelId = "";
        if (handle != 0L && NativeLlamaRuntime.isAvailable()) {
            NativeLlamaRuntime.nativeCancel(handle);
            EXECUTOR.execute(() -> NativeLlamaRuntime.nativeUnload(handle));
        }
        super.handleOnDestroy();
    }
}
