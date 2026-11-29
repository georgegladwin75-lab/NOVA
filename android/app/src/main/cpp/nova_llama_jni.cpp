#include <jni.h>
#include <llama.h>

#include <algorithm>
#include <atomic>
#include <mutex>
#include <string>
#include <vector>

static llama_model * g_model = nullptr;
static llama_context * g_context = nullptr;

static std::mutex g_mutex;
static std::once_flag g_backend_once;
static std::atomic<bool> g_cancel_generation{false};

static constexpr int32_t kContextSize = 4096;
static constexpr int32_t kBatchSize = 512;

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

static jstring make_error(JNIEnv * env, const std::string & message) {
    return env->NewStringUTF(("NOVA_ERROR: " + message).c_str());
}

static bool tokenize_prompt(
    const llama_vocab * vocab,
    const std::string & prompt,
    std::vector<llama_token> & tokens,
    std::string & error
) {
    int32_t required = llama_tokenize(
        vocab,
        prompt.c_str(),
        static_cast<int32_t>(prompt.size()),
        nullptr,
        0,
        false,
        true
    );

    if (required < 0) required = -required;
    if (required <= 0) {
        error = "Dhīr could not tokenize the conversation.";
        return false;
    }

    tokens.resize(static_cast<size_t>(required));
    int32_t count = llama_tokenize(
        vocab,
        prompt.c_str(),
        static_cast<int32_t>(prompt.size()),
        tokens.data(),
        static_cast<int32_t>(tokens.size()),
        false,
        true
    );

    if (count < 0) {
        tokens.resize(static_cast<size_t>(-count));
        count = llama_tokenize(
            vocab,
            prompt.c_str(),
            static_cast<int32_t>(prompt.size()),
            tokens.data(),
            static_cast<int32_t>(tokens.size()),
            false,
            true
        );
    }

    if (count <= 0) {
        error = "Dhīr could not tokenize the conversation.";
        return false;
    }

    tokens.resize(static_cast<size_t>(count));

    // This GGUF was exported with add_bos_token=false. Its chat template
    // expects exactly one BOS, so add it explicitly if the template helper
    // did not include it.
    const llama_token bos = llama_vocab_bos(vocab);
    if (bos >= 0 && (tokens.empty() || tokens.front() != bos)) {
        tokens.insert(tokens.begin(), bos);
    }

    return true;
}

static bool format_chat(
    const llama_model * model,
    const std::vector<llama_chat_message> & messages,
    std::string & prompt,
    std::string & error
) {
    const char * chat_template = llama_model_chat_template(model, nullptr);
    if (chat_template == nullptr) chat_template = "chatml";

    int32_t required = llama_chat_apply_template(
        chat_template,
        messages.data(),
        messages.size(),
        true,
        nullptr,
        0
    );

    if (required < 0) {
        // The model's template may contain extra Jinja logic. The Dhīr
        // template uses ChatML message boundaries; llama.cpp's ChatML
        // formatter safely handles the role/content sequence.
        required = llama_chat_apply_template(
            "chatml",
            messages.data(),
            messages.size(),
            true,
            nullptr,
            0
        );
        if (required < 0) {
            error = "NOVA could not format the Dhīr conversation.";
            return false;
        }

        std::vector<char> buffer(static_cast<size_t>(required) + 1, '\0');
        const int32_t written = llama_chat_apply_template(
            "chatml",
            messages.data(),
            messages.size(),
            true,
            buffer.data(),
            static_cast<int32_t>(buffer.size())
        );
        if (written < 0) {
            error = "NOVA could not format the Dhīr conversation.";
            return false;
        }
        prompt.assign(buffer.data(), static_cast<size_t>(written));
        return true;
    }

    std::vector<char> buffer(static_cast<size_t>(required) + 1, '\0');
    const int32_t written = llama_chat_apply_template(
        chat_template,
        messages.data(),
        messages.size(),
        true,
        buffer.data(),
        static_cast<int32_t>(buffer.size())
    );
    if (written < 0) {
        error = "NOVA could not format the Dhīr conversation.";
        return false;
    }

    prompt.assign(buffer.data(), static_cast<size_t>(written));
    return true;
}

extern "C"
JNIEXPORT jstring JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeGetBuildInfo(
    JNIEnv * env,
    jclass
) {
    return env->NewStringUTF(
        "NOVA native Dhīr engine | ZenteiQ llama.cpp e450316 | ARM64"
    );
}

extern "C"
JNIEXPORT jstring JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeLoadModel(
    JNIEnv * env,
    jclass,
    jstring model_path
) {
    if (model_path == nullptr) {
        return make_error(env, "Model path is empty.");
    }

    const char * path = env->GetStringUTFChars(model_path, nullptr);
    if (path == nullptr) {
        return make_error(env, "Could not read model path.");
    }

    std::lock_guard<std::mutex> lock(g_mutex);
    unload_model_locked();

    std::call_once(g_backend_once, []() {
        llama_backend_init();
    });

    llama_model_params model_params = llama_model_default_params();
    model_params.n_gpu_layers = 0;

    g_model = llama_model_load_from_file(path, model_params);
    env->ReleaseStringUTFChars(model_path, path);

    if (g_model == nullptr) {
        return make_error(
            env,
            "Could not load this GGUF. Check that it is a Dhīr-compatible model and that enough memory is available."
        );
    }

    llama_context_params context_params = llama_context_default_params();
    context_params.n_ctx = kContextSize;
    context_params.n_batch = kBatchSize;
    context_params.n_threads = 4;
    context_params.n_threads_batch = 4;

    g_context = llama_init_from_model(g_model, context_params);
    if (g_context == nullptr) {
        unload_model_locked();
        return make_error(env, "Model loaded, but the inference context could not be created.");
    }

    return env->NewStringUTF("OK");
}

extern "C"
JNIEXPORT void JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeCancelGeneration(
    JNIEnv *,
    jclass
) {
    g_cancel_generation.store(true, std::memory_order_relaxed);
}

extern "C"
JNIEXPORT void JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeResetGenerationCancellation(
    JNIEnv *,
    jclass
) {
    g_cancel_generation.store(false, std::memory_order_relaxed);
}

extern "C"
JNIEXPORT jstring JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeGenerate(
    JNIEnv * env,
    jclass,
    jobjectArray role_array,
    jobjectArray content_array,
    jint requested_tokens
) {
    if (role_array == nullptr || content_array == nullptr) {
        return make_error(env, "Conversation is empty.");
    }

    const jsize count = env->GetArrayLength(role_array);
    if (count <= 0 || count != env->GetArrayLength(content_array)) {
        return make_error(env, "Conversation messages are invalid.");
    }

    std::vector<std::string> roles(static_cast<size_t>(count));
    std::vector<std::string> contents(static_cast<size_t>(count));

    for (jsize i = 0; i < count; ++i) {
        auto role = static_cast<jstring>(env->GetObjectArrayElement(role_array, i));
        auto content = static_cast<jstring>(env->GetObjectArrayElement(content_array, i));

        if (role == nullptr || content == nullptr) {
            if (role != nullptr) env->DeleteLocalRef(role);
            if (content != nullptr) env->DeleteLocalRef(content);
            return make_error(env, "A conversation message is missing its role or content.");
        }

        const char * role_chars = env->GetStringUTFChars(role, nullptr);
        const char * content_chars = env->GetStringUTFChars(content, nullptr);
        if (role_chars == nullptr || content_chars == nullptr) {
            if (role_chars != nullptr) env->ReleaseStringUTFChars(role, role_chars);
            if (content_chars != nullptr) env->ReleaseStringUTFChars(content, content_chars);
            env->DeleteLocalRef(role);
            env->DeleteLocalRef(content);
            return make_error(env, "Could not read a conversation message.");
        }

        roles[static_cast<size_t>(i)] = role_chars;
        contents[static_cast<size_t>(i)] = content_chars;

        env->ReleaseStringUTFChars(role, role_chars);
        env->ReleaseStringUTFChars(content, content_chars);
        env->DeleteLocalRef(role);
        env->DeleteLocalRef(content);
    }

    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_cancel_generation.load(std::memory_order_relaxed)) {
        return make_error(env, "Generation cancelled.");
    }
    if (g_model == nullptr || g_context == nullptr) {
        return make_error(env, "Load the Dhīr model before starting an offline chat.");
    }

    std::vector<llama_chat_message> messages;
    messages.reserve(static_cast<size_t>(count));
    for (jsize i = 0; i < count; ++i) {
        const std::string & role = roles[static_cast<size_t>(i)];
        if (role != "system" && role != "user" && role != "assistant") {
            return make_error(env, "Dhīr received an unsupported conversation role.");
        }
        messages.push_back({
            role.c_str(),
            contents[static_cast<size_t>(i)].c_str()
        });
    }

    std::string prompt;
    std::string error;
    if (!format_chat(g_model, messages, prompt, error)) {
        return make_error(env, error);
    }

    const llama_vocab * vocab = llama_model_get_vocab(g_model);
    std::vector<llama_token> prompt_tokens;
    if (!tokenize_prompt(vocab, prompt, prompt_tokens, error)) {
        return make_error(env, error);
    }

    const int32_t max_tokens = std::max(1, std::min(512, static_cast<int32_t>(requested_tokens)));
    if (prompt_tokens.size() + static_cast<size_t>(max_tokens) >= static_cast<size_t>(kContextSize)) {
        return make_error(env, "This conversation is too long for Dhīr's current context. Start a new chat or shorten the history.");
    }

    llama_memory_clear(llama_get_memory(g_context), true);

    for (size_t offset = 0; offset < prompt_tokens.size(); offset += kBatchSize) {
        if (g_cancel_generation.load(std::memory_order_relaxed)) {
            return make_error(env, "Generation cancelled.");
        }
        const int32_t batch_count = static_cast<int32_t>(
            std::min(static_cast<size_t>(kBatchSize), prompt_tokens.size() - offset)
        );
        llama_batch batch = llama_batch_get_one(
            prompt_tokens.data() + offset,
            batch_count
        );
        if (llama_decode(g_context, batch) != 0) {
            return make_error(env, "Dhīr could not process the conversation prompt.");
        }
    }

    llama_sampler * sampler = llama_sampler_chain_init(
        llama_sampler_chain_default_params()
    );
    if (sampler == nullptr) {
        return make_error(env, "Dhīr could not create its text sampler.");
    }

    llama_sampler_chain_add(sampler, llama_sampler_init_top_k(40));
    llama_sampler_chain_add(sampler, llama_sampler_init_top_p(0.9f, 1));
    llama_sampler_chain_add(sampler, llama_sampler_init_temp(0.7f));
    llama_sampler_chain_add(sampler, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));

    std::string reply;
    bool cancelled = false;
    for (int32_t i = 0; i < max_tokens; ++i) {
        if (g_cancel_generation.load(std::memory_order_relaxed)) {
            cancelled = true;
            break;
        }
        const llama_token token = llama_sampler_sample(sampler, g_context, -1);
        if (llama_vocab_is_eog(vocab, token)) break;

        char piece[256];
        int32_t piece_size = llama_token_to_piece(
            vocab,
            token,
            piece,
            sizeof(piece),
            0,
            true
        );

        if (piece_size < 0) {
            std::vector<char> large_piece(static_cast<size_t>(-piece_size));
            piece_size = llama_token_to_piece(
                vocab,
                token,
                large_piece.data(),
                static_cast<int32_t>(large_piece.size()),
                0,
                true
            );
            if (piece_size > 0) reply.append(large_piece.data(), static_cast<size_t>(piece_size));
        } else if (piece_size > 0) {
            reply.append(piece, static_cast<size_t>(piece_size));
        }

        if (i + 1 < max_tokens) {
            llama_batch next = llama_batch_get_one(
                const_cast<llama_token *>(&token),
                1
            );
            if (llama_decode(g_context, next) != 0) break;
        }
    }

    llama_sampler_free(sampler);

    if (cancelled || g_cancel_generation.load(std::memory_order_relaxed)) {
        return make_error(env, "Generation cancelled.");
    }

    if (reply.empty()) {
        return make_error(env, "Dhīr finished without producing text. Try a shorter message.");
    }

    return env->NewStringUTF(reply.c_str());
}

extern "C"
JNIEXPORT void JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeUnloadModel(
    JNIEnv *,
    jclass
) {
    std::lock_guard<std::mutex> lock(g_mutex);
    unload_model_locked();
}

extern "C"
JNIEXPORT jboolean JNICALL
Java_com_nova_assistant_NovaLlamaNative_nativeIsModelLoaded(
    JNIEnv *,
    jclass
) {
    std::lock_guard<std::mutex> lock(g_mutex);
    return (g_model != nullptr && g_context != nullptr) ? JNI_TRUE : JNI_FALSE;
}
