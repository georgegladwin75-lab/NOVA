#include <jni.h>
#include <llama.h>

#include <mutex>
#include <string>

static llama_model * g_model = nullptr;
static llama_context * g_context = nullptr;

static std::mutex g_mutex;
static std::once_flag g_backend_once;

static void unload_model_locked() {
    if (g_context != nullptr) {
        llama_free(g_context);
        g_context = nullptr;
    }

    if (g_model != nullptr) {
        llama_model_free(g_model);
        g_model = nullptr;
    }
}

extern "C"
JNIEXPORT jstring JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeGetBuildInfo(
    JNIEnv* env,
    jclass
) {
    return env->NewStringUTF(
        "NOVA native foundation | llama.cpp a1a68eb | ARM64"
    );
}

extern "C"
JNIEXPORT jstring JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeLoadModel(
    JNIEnv* env,
    jclass,
    jstring model_path
) {
    if (model_path == nullptr) {
        return env->NewStringUTF("Model path is empty.");
    }

    const char* path = env->GetStringUTFChars(model_path, nullptr);

    if (path == nullptr) {
        return env->NewStringUTF("Could not read model path.");
    }

    std::lock_guard<std::mutex> lock(g_mutex);

    unload_model_locked();

    std::call_once(g_backend_once, []() {
        llama_backend_init();
    });

    llama_model_params model_params =
        llama_model_default_params();

    model_params.n_gpu_layers = 0;

    g_model = llama_model_load_from_file(path, model_params);

    env->ReleaseStringUTFChars(model_path, path);

    if (g_model == nullptr) {
        return env->NewStringUTF(
            "Could not load GGUF model. Check the model file and available memory."
        );
    }

    llama_context_params context_params =
        llama_context_default_params();

    context_params.n_ctx = 2048;
    context_params.n_batch = 256;
    context_params.n_threads = 4;
    context_params.n_threads_batch = 4;

    g_context = llama_init_from_model(g_model, context_params);

    if (g_context == nullptr) {
        unload_model_locked();

        return env->NewStringUTF(
            "Model loaded, but inference context creation failed."
        );
    }

    return env->NewStringUTF("OK");
}

extern "C"
JNIEXPORT void JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeUnloadModel(
    JNIEnv*,
    jclass
) {
    std::lock_guard<std::mutex> lock(g_mutex);
    unload_model_locked();
}

extern "C"
JNIEXPORT jboolean JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeIsModelLoaded(
    JNIEnv*,
    jclass
) {
    std::lock_guard<std::mutex> lock(g_mutex);

    return (g_model != nullptr && g_context != nullptr)
        ? JNI_TRUE
        : JNI_FALSE;
}
