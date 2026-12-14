# NOVA on-device language model

**Decision update (2026-12-14):** The project has retired Android-native/offline chat inference from the active roadmap. The llama.cpp notes below are historical implementation context only. Current NOVA uses the authenticated server-side agent with interchangeable configured providers.


## Decision

NOVA needs a real Android-native inference path before it can claim that chat runs on the phone without an AI-provider API or a separate model server.

The current app is a Capacitor 8 shell. Its normal chat flow in `src/App.tsx` posts to `/api/agent`, and the agent orchestration and tool execution live in the Node server. Adding an Android model library alone will not make that existing flow local.

Candidate runtime: **llama.cpp Android binding** (GGUF models). Its upstream Android example exposes an `AiChat` facade and `InferenceEngine`, and can load a model from app-private storage. The upstream Android build documentation also describes ARM64 Android builds. See:
- https://github.com/ggml-org/llama.cpp/tree/master/examples/llama.android
- https://github.com/ggml-org/llama.cpp/blob/master/docs/android.md
- https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md

MLC LLM is an alternative, but its Android integration requires model conversion/packaging and native runtime/model libraries. That is a larger initial integration surface for this existing Capacitor app:
- https://llm.mlc.ai/docs/deploy/android

## Current verified repository facts

- The app uses Capacitor Android (8.x).
- `android/app/build.gradle` currently restricts packaging to `arm64-v8a`.
- `MainActivity.java` registers existing NOVA Capacitor plugins.
- Sherpa-ONNX is currently used by the wake-word plugin; it is not the chat LLM runtime.
- `src/App.tsx` sends chat requests to `/api/agent` and polls the server for task completion.
- `server/agent.js` performs tool orchestration on the Node server.
- The existing server-side Ollama-compatible provider removes per-token AI-provider billing when the server can reach that model endpoint. It does not by itself provide phone-local inference.

## Implemented first milestone: private GGUF model storage

The Android app now registers a `NovaModelStore` Capacitor plugin. It can:
- Open Android's system document picker for a `.gguf` file.
- Copy the selected file into NOVA's app-private `files/models` directory.
- Enforce a 12 GiB import ceiling and preserve a 100 MiB free-space reserve.
- Calculate and display a SHA-256 fingerprint for the imported bytes. This is an integrity fingerprint only; it is not a publisher-signature or trusted-checksum verification.
- List imported model files and delete them from private storage.
- Report available storage and explicitly report that the inference runtime is not yet installed.

The Settings screen exposes import, list, delete, and storage status. Imported model files are **not yet loadable for inference**. Chat still uses the server agent flow. Do not describe this milestone as on-device AI inference.

## Required architecture

1. Add a small Capacitor plugin boundary for on-device model operations. Keep native runtime code behind this boundary; do not put model logic in React components.
2. Add model lifecycle operations: inspect device/runtime capability, list installed models, import/download a model into app-private storage, verify its size/hash, load, unload, and generate.
3. Start with a small quantized GGUF model (roughly 1B–3B class) and a conservative context length. Do not bundle model weights inside the APK; let the user download/import them separately after checking storage and network.
4. Route ordinary chat to the native runtime when the user enables On-device mode. Preserve the existing server agent as a separate mode until tool execution is deliberately migrated.
5. Move agent orchestration behind a provider-neutral interface only after the native generation path works. Sensitive tools must continue to require explicit user approval and server-side permission checks.
6. Treat network tools as optional capabilities. A local model does not make web search, email, Google, or other third-party services free or credentialless.
7. Keep model responses honest: current facts need retrieval and evidence; never let model weights be presented as live verification.

## Security and privacy requirements

- Do not use chat history, user files, contacts, location, or other personal data as training data.
- Do not upload prompts or model files to a model vendor in on-device mode.
- Keep imported model files in app-private storage unless the user explicitly exports them.
- Verify model download integrity with a published checksum when one is available. Do not trust a filename or a user-supplied URL as proof of authenticity.
- Do not expose a local inference HTTP port to the public internet.
- Keep action approval and authorization outside the model. A model response is never itself permission to send a message, make a call, or modify an account.

## Build and acceptance gates

Do not merge a native runtime dependency until all gates pass:

- Android Gradle sync and debug APK build pass on the repository's configured toolchain.
- The plugin loads and unloads a tiny test model without blocking the UI thread.
- A fixed prompt returns non-empty output and reports the model/runtime identity.
- Cancellation, repeated load/unload, low-storage, corrupt-model, and app-background cases are handled.
- A physical ARM64 device test records model size, peak memory, first-token latency, generation speed, and thermal behavior.
- Existing wake-word and phone-action plugins still work.
- The current server-backed agent path remains functional when on-device mode is disabled.

## Important limitations

This document is an integration plan, not evidence that native inference has been implemented or tested. The Realme GT 6 has not yet been tested with a NOVA-native LLM. Do not promise that a 7B model will run smoothly. Start small, measure on the actual phone, and increase model size only when memory, speed, and heat measurements support it.
