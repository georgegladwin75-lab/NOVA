# NOVA Android on-device AI: implementation decision

Status: design decision; no runtime integration has been merged yet.

## Current app boundary

- NOVA is a React/Vite app packaged with Capacitor Android 8.
- The Android host is Java `BridgeActivity` with registered Capacitor plugins.
- The current conversation and agent orchestration live in the Node server (`/api/chat` and agent routes).
- The Mika 0.1.52 archive contains Sherpa ONNX for offline speech recognition. It does not contain an LLM runtime or a GGUF/LiteRT language model. Do not treat Sherpa ONNX as a text-generation engine.

## Candidate runtime

Use Google's LiteRT-LM Android Kotlin API as the first native-runtime evaluation, rather than adding a large unverified llama.cpp binary dependency.

- Google documents `com.google.ai.edge.litertlm:litertlm-android` and model files stored in app-private storage, outside the APK.
- Engine initialization and generation must run on a dedicated background executor. Engine and Conversation lifecycle must be serialized and closed exactly once.
- The basic Android integration skill is text-chat focused and excludes image/audio input, tool calling and NPU backends. However, the current LiteRT-LM Kotlin API separately documents manual/automatic tool calling. This makes a native tool bridge technically possible, but tool execution must remain permission-checked by NOVA.
- Google ADK Kotlin provides a LiteRT-LM backend and a runnable Android example with tool calling. Evaluate both direct LiteRT-LM tool APIs and ADK Kotlin before selecting the integration; do not assume arbitrary models support tool calling.

## Required implementation phases

1. **Runtime proof of concept:** add LiteRT-LM behind an isolated Capacitor plugin. Download a compatible model to app-private storage with visible progress, size verification, cancellation, and a user-controlled delete action. Never bundle multi-GB weights in the APK.
2. **Lifecycle and device test:** load/unload on a single background executor; stream output; handle app backgrounding, low memory, thermal throttling, cancellation and corrupt/partial model files. Test on a physical Realme GT 6 before enabling by default.
3. **Conversation routing:** add an explicit Local / Server selection. Local mode must send prompts to the native runtime directly and must not silently forward messages to a paid provider. Make the active route visible in Settings.
4. **Agent tools:** evaluate ADK Kotlin LiteRT-LM tool calling and build a narrow, permission-checked bridge to NOVA's existing tools. Keep authorization, confirmation, audit logging and rate limits on the trusted side; model output must never grant itself permissions.
5. **Fallback policy:** if local model is missing or fails, show the failure and ask before switching to server mode. Never silently incur provider charges.
6. **Validation:** run web TypeScript build, Android `assembleDebug`, unit tests, then physical-device inference and thermal/memory tests. Do not mark the feature complete from compilation alone.

## Model and privacy rules

- Start with a small compatible model and conservative context length; do not assume a 7B model will be fast or thermally sustainable on the phone.
- Keep downloaded weights in app-private storage and show their source, license, size and model identifier.
- Do not train on the user's chats, files, account data or other personal information. Local inference is not training.
- Current facts must still use live retrieval when requested; model weights are not a reliable source for changing information.
- External services such as web search, Google integrations or speech services may still require their own credentials. Local inference only removes the AI-provider inference key/billing dependency.

## References

- Android LiteRT-LM guide: https://developers.google.com/edge/litert-lm/android
- Android LiteRT-LM integration skill and lifecycle guidance: https://developer.android.com/agents/skills/device-ai/litert/litert-lm/skill
- Google ADK Kotlin on-device LiteRT-LM backend and Android tool-calling example: https://github.com/google/adk-kotlin
- LiteRT-LM Kotlin API manual tool-calling guide: https://github.com/google-ai-edge/LiteRT-LM/blob/main/docs/api/kotlin/getting_started.md
- llama.cpp Android implementation reference: https://github.com/ggml-org/llama.cpp/blob/master/docs/android.md
