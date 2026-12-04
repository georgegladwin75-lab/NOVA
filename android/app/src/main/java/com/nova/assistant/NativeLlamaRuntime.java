package com.nova.assistant;

final class NativeLlamaRuntime {
    private static final boolean AVAILABLE;

    static {
        boolean loaded = false;
        try {
            System.loadLibrary("ggml-base");
            System.loadLibrary("ggml-cpu");
            System.loadLibrary("ggml");
            System.loadLibrary("llama");
            System.loadLibrary("nova_llama_jni");
            loaded = true;
        } catch (UnsatisfiedLinkError error) {
            android.util.Log.e("NOVA-Llama", "Native inference libraries are unavailable", error);
        }
        AVAILABLE = loaded;
    }

    private NativeLlamaRuntime() {}

    static boolean isAvailable() { return AVAILABLE; }
    static native long nativeLoad(String modelPath, int contextSize, int threads);
    static native String nativeGenerate(long handle, String prompt, int maxTokens);
    static native void nativeCancel(long handle);
    static native void nativeResetCancel(long handle);
    static native void nativeUnload(long handle);
}
