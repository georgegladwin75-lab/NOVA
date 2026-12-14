# Testing NOVA's Android Local Model Runtime

**Retired:** This guide describes the legacy Android GGUF/llama.cpp feature. On-device inference is not part of the current NOVA product direction; the current APK workflow does not build that runtime and the app no longer exposes its model controls. Do not use this guide for current releases.


This guide applies only to a debug APK built from a commit whose Android CI completed successfully after the llama.cpp JNI integration.

## Before testing

- Use a 64-bit ARM Android phone. The first package targets only `arm64-v8a`.
- Keep at least 2 GB free for the recommended GGUF download, temporary download file, and Android runtime headroom.
- Start with the Qwen2.5 1.5B Instruct Q4_K_M model. The download is roughly 1.1 GB; exact size may change at the source.
- Close memory-heavy apps before loading the model. Android shares physical RAM between the app, operating system, and other processes.

## Test the local model panel

1. Install the CI debug APK on the phone.
2. Open NOVA Settings and open Phone model library.
3. Confirm the status reports `llama.cpp ready`. If it reports that native libraries are unavailable, this APK does not contain the native runtime.
4. Download the recommended Qwen GGUF model, or import a compatible GGUF file.
5. Select **Load for local inference** beside the model. The initial context is 2,048 tokens and the thread count is limited by the Android plugin.
6. Use the Local model test prompt and select **Generate locally**.
7. Try a second prompt to verify the KV cache is cleared between requests.
8. Test cancellation, then unload the model before leaving Settings.

## Offline-path check

1. Download the model and load it while online.
2. Enable airplane mode and ensure both Wi-Fi and mobile data are off.
3. Generate a new local test response.
4. If the response succeeds, the native generation path did not need the configured NOVA server or an inference-provider API.
5. Re-enable networking only after the test is complete.

This is a practical offline smoke test, not a packet-capture audit. A stronger network-isolation test should inspect device traffic and server logs.

## Stability and thermal checks

- Repeat short prompts several times.
- Test cancellation during generation.
- Unload and reload the model.
- Switch NOVA to the background and return.
- Watch device temperature and battery use. Stop if the phone becomes uncomfortably hot.
- Do not increase context or output limits until memory and thermal behavior are measured.

## Current product boundary

The local panel tests direct on-device text generation. The regular NOVA chat flow remains server-backed at this stage. Web search, connected accounts, remote tools, and other agent features are not automatically available in local-only mode. There is no silent fallback from this local test panel to a hosted inference provider.

The current first local model is a Qwen checkpoint with NOVA's local identity/factuality instructions. It is not yet a separately trained NOVA foundation checkpoint. No real-device test is claimed until results are recorded against the exact phone model, Android version, APK commit, model file fingerprint, and test outcome.
