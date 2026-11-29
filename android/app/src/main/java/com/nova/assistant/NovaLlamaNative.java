package com.nova.assistant;

public final class NovaLlamaNative {
    private static boolean loaded = false;

    static {
        try {
            System.loadLibrary("nova_llama");
            loaded = true;
        } catch (UnsatisfiedLinkError error) {
            loaded = false;
        }
    }

    private NovaLlamaNative() {}

    public static boolean isLoaded() {
        return loaded;
    }

    public static native String nativeGetBuildInfo();
    public static native String nativeLoadModel(String path);
    public static native String nativeGenerate(
        String[] roles,
        String[] contents,
        int maxTokens
    );
    public static native void nativeCancelGeneration();
    public static native void nativeResetGenerationCancellation();
    public static native void nativeUnloadModel();
    public static native boolean nativeIsModelLoaded();
}
