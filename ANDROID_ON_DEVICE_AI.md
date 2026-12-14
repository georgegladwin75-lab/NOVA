# NOVA Android on-device AI

**Status update (2026-12-14):** This document is historical. On-device llama.cpp inference, GGUF downloads and This Phone chat mode are retired from the active NOVA scope. The Android workflow no longer builds the native runtime, and the app no longer exposes Phone mode or model download controls. Do not follow the steps below for the current product.


Status: **llama.cpp, the JNI bridge, the Capacitor inference plugin, the private GGUF model store, and Local / Server chat routing are implemented in the feature branch.** The CI debug APK was built successfully in [Android workflow run 47511786697](https://github.com/georgegladwin75-lab/NOVA/actions/runs/47511786697). The GitHub Actions workflows have since been removed, so the same native build now runs locally: `tools/build-llama-android.sh` stages the pinned arm64-v8a llama.cpp libraries, headers and licence before `npx cap sync android`.

## Current implementation

- Pinned llama.cpp source is cross-compiled for Android arm64-v8a.
- The app packages the llama.cpp/GGML shared libraries and NOVA JNI bridge.
- GGUF files are stored in app-private storage; users can download the recommended Qwen2.5 1.5B Instruct Q4_K_M model, import another GGUF, list models, and delete them.
- Local inference runs through the native plugin on a single background executor. Context and output are bounded, cancellation and unload are exposed, and generation limits respond to Android thermal status.
- The chat UI has explicit **This Phone** and **NOVA Server** modes. Local mode does not silently fall back to a remote inference provider and clearly lacks web search, external tools, and image chat.
- The recommended Qwen GGUF download is pinned to immutable Hugging Face revision `dd26da440ef0330c47919d1ecae0966d24022222` and verified against the SHA-256 published in that file's Hugging Face metadata before installation. Imported GGUF files receive a local fingerprint only. Neither path verifies a cryptographic publisher signature. The downloaded model is a replaceable foundation-model backend, not an independently trained NOVA checkpoint.

## Still required before calling on-device AI device-validated

- Test model download, load, generation, cancellation, unload, repeated requests, app backgrounding, low memory/storage, and thermal behavior on a physical device.
- Perform an airplane-mode test to prove Local mode never calls the server.
- Validate sustained performance and battery/temperature behavior on the target Realme GT 6.
- Configure a reachable NOVA backend URL for Server mode; the CI APK uses a placeholder URL.
- Build and verify a production-signed release separately. The current CI artifact is a debug build and targets arm64-v8a only.

## Model and privacy rules

- Keep downloaded weights in app-private storage and show their source, pinned revision, license, size, and model identifier. Reject the recommended download if its pinned SHA-256 does not match.
- Never train on personal conversations, files, phone contents, credentials, or private connected-app data.
- Local inference removes the AI-provider inference request; it does not provide live web search or external service credentials.
- Do not describe a model as NOVA's own trained foundation checkpoint until a reproducible training run creates a versioned artifact with an evaluation report.

## Detailed implementation and acceptance criteria

See docs/NOVA_ON_DEVICE_INFERENCE.md for native build details, lifecycle constraints, model routing, and the device-validation checklist.
