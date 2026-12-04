#include <jni.h>
#include <llama.h>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace {
struct NovaSession {
    llama_model * model = nullptr;
    llama_context * context = nullptr;
    llama_sampler * sampler = nullptr;
    std::atomic<bool> cancelled{false};
    std::mutex generationMutex;
};

std::once_flag backendOnce;

NovaSession * fromHandle(jlong handle) {
    return reinterpret_cast<NovaSession *>(static_cast<intptr_t>(handle));
}

jstring toJavaString(JNIEnv * env, const std::string & utf8) {
    std::vector<jchar> utf16;
    for (size_t i = 0; i < utf8.size();) {
        const unsigned char first = static_cast<unsigned char>(utf8[i]);
        uint32_t codepoint = 0;
        size_t width = 1;
        if (first < 0x80) codepoint = first;
        else if ((first & 0xE0) == 0xC0 && i + 1 < utf8.size()) {
            codepoint = ((first & 0x1F) << 6) | (static_cast<unsigned char>(utf8[i + 1]) & 0x3F); width = 2;
        } else if ((first & 0xF0) == 0xE0 && i + 2 < utf8.size()) {
            codepoint = ((first & 0x0F) << 12) | ((static_cast<unsigned char>(utf8[i + 1]) & 0x3F) << 6) |
                        (static_cast<unsigned char>(utf8[i + 2]) & 0x3F); width = 3;
        } else if ((first & 0xF8) == 0xF0 && i + 3 < utf8.size()) {
            codepoint = ((first & 0x07) << 18) | ((static_cast<unsigned char>(utf8[i + 1]) & 0x3F) << 12) |
                        ((static_cast<unsigned char>(utf8[i + 2]) & 0x3F) << 6) |
                        (static_cast<unsigned char>(utf8[i + 3]) & 0x3F); width = 4;
        } else { codepoint = 0xFFFD; }
        i += width;
        if (codepoint <= 0xFFFF) utf16.push_back(static_cast<jchar>(codepoint));
        else if (codepoint <= 0x10FFFF) {
            codepoint -= 0x10000;
            utf16.push_back(static_cast<jchar>(0xD800 + (codepoint >> 10)));
            utf16.push_back(static_cast<jchar>(0xDC00 + (codepoint & 0x3FF)));
        } else utf16.push_back(static_cast<jchar>(0xFFFD));
    }
    return env->NewString(utf16.data(), static_cast<jsize>(utf16.size()));
}

std::string toUtf8(JNIEnv * env, jstring value) {
    if (value == nullptr) return {};
    const jsize length = env->GetStringLength(value);
    const jchar * chars = env->GetStringChars(value, nullptr);
    if (chars == nullptr) return {};
    std::string result;
    result.reserve(static_cast<size_t>(length) * 3);
    for (jsize i = 0; i < length; ++i) {
        uint32_t codepoint = chars[i];
        if (codepoint >= 0xD800 && codepoint <= 0xDBFF && i + 1 < length &&
            chars[i + 1] >= 0xDC00 && chars[i + 1] <= 0xDFFF) {
            codepoint = 0x10000 + ((codepoint - 0xD800) << 10) + (chars[++i] - 0xDC00);
        } else if (codepoint >= 0xD800 && codepoint <= 0xDFFF) {
            codepoint = 0xFFFD;
        }
        if (codepoint <= 0x7F) result.push_back(static_cast<char>(codepoint));
        else if (codepoint <= 0x7FF) {
            result.push_back(static_cast<char>(0xC0 | (codepoint >> 6)));
            result.push_back(static_cast<char>(0x80 | (codepoint & 0x3F)));
        } else if (codepoint <= 0xFFFF) {
            result.push_back(static_cast<char>(0xE0 | (codepoint >> 12)));
            result.push_back(static_cast<char>(0x80 | ((codepoint >> 6) & 0x3F)));
            result.push_back(static_cast<char>(0x80 | (codepoint & 0x3F)));
        } else {
            result.push_back(static_cast<char>(0xF0 | (codepoint >> 18)));
            result.push_back(static_cast<char>(0x80 | ((codepoint >> 12) & 0x3F)));
            result.push_back(static_cast<char>(0x80 | ((codepoint >> 6) & 0x3F)));
            result.push_back(static_cast<char>(0x80 | (codepoint & 0x3F)));
        }
    }
    env->ReleaseStringChars(value, chars);
    return result;
}

void releaseSession(NovaSession * session) {
    if (!session) return;
    session->cancelled.store(true);
    if (session->sampler) llama_sampler_free(session->sampler);
    if (session->context) llama_free(session->context);
    if (session->model) llama_model_free(session->model);
    delete session;
}
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_nova_assistant_NativeLlamaRuntime_nativeLoad(
        JNIEnv * env, jclass, jstring modelPath, jint contextSize, jint threads) {
    const std::string path = toUtf8(env, modelPath);
    if (path.empty() || contextSize < 512 || contextSize > 4096 || threads < 1 || threads > 8) return 0;

    std::call_once(backendOnce, [] { llama_backend_init(); });
    auto session = std::make_unique<NovaSession>();

    llama_model_params modelParams = llama_model_default_params();
    modelParams.n_gpu_layers = 0;
    session->model = llama_model_load_from_file(path.c_str(), modelParams);
    if (!session->model) return 0;

    llama_context_params contextParams = llama_context_default_params();
    contextParams.n_ctx = static_cast<uint32_t>(contextSize);
    contextParams.n_batch = static_cast<uint32_t>(contextSize);
    contextParams.n_ubatch = 128;
    contextParams.n_threads = threads;
    contextParams.n_threads_batch = threads;
    contextParams.offload_kqv = false;
    session->context = llama_init_from_model(session->model, contextParams);
    if (!session->context) {
        llama_model_free(session->model);
        session->model = nullptr;
        return 0;
    }

    llama_sampler_chain_params samplerParams = llama_sampler_chain_default_params();
    session->sampler = llama_sampler_chain_init(samplerParams);
    if (!session->sampler) {
        llama_free(session->context);
        llama_model_free(session->model);
        return 0;
    }
    llama_sampler_chain_add(session->sampler, llama_sampler_init_greedy());

    return static_cast<jlong>(reinterpret_cast<intptr_t>(session.release()));
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nova_assistant_NativeLlamaRuntime_nativeGenerate(
        JNIEnv * env, jclass, jlong handle, jstring promptValue, jint maxTokens) {
    NovaSession * session = fromHandle(handle);
    if (!session || !session->model || !session->context || maxTokens < 1 || maxTokens > 512) return nullptr;
    std::lock_guard<std::mutex> lock(session->generationMutex);
    std::string prompt = toUtf8(env, promptValue);
    if (prompt.empty()) return env->NewStringUTF("");

    const llama_vocab * vocab = llama_model_get_vocab(session->model);
    const llama_chat_message messages[2] = {
        {"system", "You are NOVA: an independent AI assistant and agent system. Your architecture is hybrid: NOVA owns its identity, orchestration, memory policy, safety rules, and tool-permission layer; the language model loaded underneath is a replaceable foundation-model backend, not the NOVA foundation checkpoint. Never claim this backend was trained as NOVA. In this Local phone mode, answer using only the supplied conversation and your trained knowledge. You have no web access, external tools, or live information unless the application explicitly provides a verified tool result. Never claim to have searched, opened files, inspected the phone, or performed actions unless a tool actually did so. Your autonomy is approval-based: you may reason, plan, and prepare proposals, but sensitive or external side effects require explicit user approval through the application. Do not use personal conversations, files, or private device data for model training. Be direct, accurate, and honest about uncertainty and limitations. When asked who you are, identify as NOVA and explain that the currently loaded model is a replaceable backend; do not invent its model name or version."},
        {"user", prompt.c_str()}
    };
    const char * tmpl = llama_model_chat_template(session->model, nullptr);
    if (tmpl == nullptr) return nullptr;
    int32_t formattedSize = std::max<int32_t>(1024, static_cast<int32_t>(prompt.size() * 4 + 512));
    std::vector<char> formatted(static_cast<size_t>(formattedSize));
    int32_t formattedLength = llama_chat_apply_template(tmpl, messages, 2, true,
                                                        formatted.data(), formattedSize);
    if (formattedLength < 0) return nullptr;
    if (formattedLength >= formattedSize) {
        formatted.resize(static_cast<size_t>(formattedLength + 1));
        formattedLength = llama_chat_apply_template(tmpl, messages, 2, true,
                                                    formatted.data(), static_cast<int32_t>(formatted.size()));
        if (formattedLength < 0) return nullptr;
    }
    std::string input(formatted.data(), static_cast<size_t>(formattedLength));

    int32_t tokenCapacity = std::max<int32_t>(256, static_cast<int32_t>(input.size() + 32));
    std::vector<llama_token> tokens(static_cast<size_t>(tokenCapacity));
    int32_t tokenCount = llama_tokenize(vocab, input.c_str(), static_cast<int32_t>(input.size()),
                                        tokens.data(), tokenCapacity, true, true);
    if (tokenCount < 0) {
        tokenCapacity = -tokenCount;
        tokens.resize(static_cast<size_t>(tokenCapacity));
        tokenCount = llama_tokenize(vocab, input.c_str(), static_cast<int32_t>(input.size()),
                                    tokens.data(), tokenCapacity, true, true);
    }
    if (tokenCount <= 0 || static_cast<uint32_t>(tokenCount) >= llama_n_ctx(session->context)) return nullptr;
    tokens.resize(static_cast<size_t>(tokenCount));

    llama_memory_clear(llama_get_memory(session->context), true);
    llama_sampler_reset(session->sampler);
    llama_batch batch = llama_batch_init(tokenCount, 0, 1);
    if (!batch.token || !batch.pos || !batch.n_seq_id || !batch.seq_id || !batch.logits) {
        llama_batch_free(batch);
        return nullptr;
    }
    batch.n_tokens = tokenCount;
    for (int32_t i = 0; i < tokenCount; ++i) {
        batch.token[i] = tokens[static_cast<size_t>(i)];
        batch.pos[i] = i;
        batch.n_seq_id[i] = 1;
        batch.seq_id[i][0] = 0;
        batch.logits[i] = (i == tokenCount - 1) ? 1 : 0;
    }

    if (llama_decode(session->context, batch) != 0) {
        llama_batch_free(batch);
        return nullptr;
    }

    std::string output;
    const llama_token eos = llama_vocab_eos(vocab);
    for (int32_t step = 0; step < maxTokens && tokenCount + step < static_cast<int32_t>(llama_n_ctx(session->context)) && !session->cancelled.load(); ++step) {
        const llama_token token = llama_sampler_sample(session->sampler, session->context, -1);
        if (llama_vocab_is_eog(vocab, token) || token == eos) break;
        char piece[1024];
        int32_t pieceSize = llama_token_to_piece(vocab, token, piece, sizeof(piece), 0, true);
        if (pieceSize < 0) {
            std::vector<char> expandedPiece(static_cast<size_t>(-pieceSize));
            pieceSize = llama_token_to_piece(vocab, token, expandedPiece.data(),
                                             static_cast<int32_t>(expandedPiece.size()), 0, true);
            if (pieceSize > 0) output.append(expandedPiece.data(), static_cast<size_t>(pieceSize));
        } else if (pieceSize > 0) {
            output.append(piece, static_cast<size_t>(pieceSize));
        }

        if (step + 1 >= maxTokens) break;
        batch.n_tokens = 1;
        batch.token[0] = token;
        batch.pos[0] = tokenCount + step;
        batch.n_seq_id[0] = 1;
        batch.seq_id[0][0] = 0;
        batch.logits[0] = 1;
        if (llama_decode(session->context, batch) != 0) break;
    }
    llama_batch_free(batch);
    if (session->cancelled.load()) return env->NewStringUTF("");
    return toJavaString(env, output);
}

extern "C" JNIEXPORT void JNICALL
Java_com_nova_assistant_NativeLlamaRuntime_nativeCancel(JNIEnv *, jclass, jlong handle) {
    NovaSession * session = fromHandle(handle);
    if (session) session->cancelled.store(true);
}

extern "C" JNIEXPORT void JNICALL
Java_com_nova_assistant_NativeLlamaRuntime_nativeUnload(JNIEnv *, jclass, jlong handle) {
    releaseSession(fromHandle(handle));
}

extern "C" JNIEXPORT void JNICALL
Java_com_nova_assistant_NativeLlamaRuntime_nativeResetCancel(JNIEnv *, jclass, jlong handle) {
    NovaSession * session = fromHandle(handle);
    if (session) session->cancelled.store(false);
}
