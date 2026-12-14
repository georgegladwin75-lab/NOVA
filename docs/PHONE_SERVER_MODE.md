# NOVA Phone Server Mode

**Status update (2026-12-14):** This document's local-model inference target is retired. The active direction is a provider-neutral agent hosted by an authenticated NOVA server; the Android app is a client. Do not treat the GGUF/native-inference steps below as current or supported.


## Goal

Use the Realme GT 6 (16 GB RAM / 512 GB storage) as NOVA's self-hosted inference server. The Android app remains the user interface. The phone runs the model locally and serves authenticated requests to NOVA. The same phone can use the app and host the inference service; other devices may connect only through a private, authenticated network path.

This avoids paid AI-provider inference tokens. It does not make electricity, mobile data, internet tools, or optional hosting/tunnel services free.

## Current repository state

This is a target architecture, not a completed feature.

- The Android app has private GGUF model storage (import/list/delete).
- The Android app does not yet include llama.cpp, a native inference runtime, or a background inference service.
- The existing Node backend can call an OpenAI-compatible inference endpoint, but it is not currently packaged as an Android service.
- The app supports a user-configurable backend URL in Settings, stored locally on the device; a build-time `VITE_API_BASE_URL` remains the default when no override is saved.
- The URL setting only points the app at an existing reachable backend. It does not deploy a backend, start inference on the phone, or implement device pairing. Use HTTPS for remote connections; plain HTTP may be blocked by Android network security policy.
- Do not describe model storage as model loading or inference.

## Implemented milestone: one-tap starter-model download

The Android model-store plugin now includes an in-app download path for the official Qwen `Qwen2.5-1.5B-Instruct-GGUF` repository's `qwen2.5-1.5b-instruct-q4_k_m.gguf` file.

- The Settings screen offers a one-tap download, progress updates, cancellation, and the existing private model list/delete controls.
- The downloader uses HTTPS, follows only a limited number of redirects to Hugging Face-controlled hosts, enforces a 2 GiB maximum, checks free storage, writes to a temporary file, checks the GGUF magic header, calculates SHA-256, and renames the completed file into app-private storage.
- The model card lists Apache-2.0. The calculated SHA-256 is a local fingerprint only: the current downloader does **not** compare it with a trusted publisher checksum or signature, so it explicitly reports `publisherChecksumVerified=false`.
- The download runs while the app's plugin call is alive; it is not a resumable Android background download service. A process death or network interruption can require starting again.
- This downloads model weights only. It does not install llama.cpp, load the model, run inference, or make the phone-hosted server operational.

Source and model metadata: [Qwen official GGUF repository](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF).

## Recommended architecture

### Phase 1 — prove inference on the phone

Use a maintained Android-compatible llama.cpp build/server in a foreground service, or a small dedicated Android native runtime integration. Start with a 1B–3B instruct model in a supported quantization. Measure actual RAM, temperature, first-token latency, tokens/second, battery drain, and stability on the Realme GT 6 before considering 7B.

The runtime must expose a narrow local API or a native bridge. Bind only to loopback for same-device use. Do not bind an unauthenticated inference endpoint to all network interfaces.

### Phase 2 — integrate NOVA

Add an Android foreground service with a persistent notification and explicit Start/Stop controls. The service owns model lifecycle, serializes inference requests, supports cancellation, and reports status. Generation must run off the UI thread. The app should show model download, verification, load, unload, and inference states separately.

Prefer a native Capacitor plugin bridge for same-device calls. This avoids exposing a local HTTP port unnecessarily. If an HTTP endpoint is required, use loopback-only binding, a random per-install secret, strict request size limits, and local-only access controls.

### Phase 3 — automatic model setup

Provide a model catalogue backed by publisher-controlled or otherwise verifiable metadata. Each entry must include:

- model and publisher identity;
- exact download URL and source;
- model format, quantization, file size and hardware requirements;
- license identifier and link to the actual license;
- publisher checksum/signature when available;
- retrieval timestamp and verification result.

Download to a temporary file, enforce size and free-space limits, verify the publisher checksum/signature when available, then atomically move the file into private app storage. A locally calculated SHA-256 fingerprint is useful for identifying a file but does not prove publisher authenticity. Never claim verification when no trusted expected checksum or signature exists.

No manual GGUF file handling should be required in the finished UX. The user chooses a model from the in-app catalogue and taps Download/Install. Downloading is a one-time setup unless the user changes models.

### Phase 4 — online access and other devices

For the same phone, the app talks to its local inference runtime without leaving the device. Internet search and other online tools remain separate capabilities and require connectivity and, where applicable, their own service credentials.

For another device to use the phone-hosted model, use a private VPN such as a device-to-device mesh VPN. Do not expose llama.cpp/Ollama ports directly to the public internet. Require authentication, TLS on remote paths, rate limits, request limits, and revocable device pairing.

Android background execution, battery optimization, thermal throttling, mobile carrier NAT, changing IP addresses, and loss of connectivity mean the phone cannot be promised as an always-on public cloud server. A foreground service improves continuity but cannot guarantee uptime.

## Agent and tool architecture

The model generates responses and may propose tool calls. NOVA's trusted agent/backend remains responsible for validating tool names, schemas, permissions, rate limits, audit logging, and user confirmation. Never let model output directly execute privileged device or account actions.

A small phone model may not reliably perform tool calling. Test the exact model/runtime combination with the existing agent evaluation set before enabling tools. Keep server-backed agent mode as a fallback until local inference and tool calling pass tests. Do not silently fall back to a metered provider.

## Privacy and data policy

- Do not train or fine-tune on the user's chats, files, contacts, account data, or device content.
- Do not upload imported model files or personal data as part of model setup.
- Use public/licensed data only for any future training work, with source, license, retrieval date, and review provenance.
- Prefer live retrieval for current facts. Cite sources and state uncertainty; never invent facts.
- Keep secrets out of logs and model prompts wherever possible.

## Acceptance tests before calling it complete

1. A clean install can discover, download, verify (when a trusted publisher digest exists), and install a supported model without manual file selection.
2. Model load/unload and generation work on the actual Realme GT 6.
3. The service survives screen-off and ordinary app navigation for a measured test period, and clearly reports when Android stops it.
4. Start/stop, cancellation, low-storage, corrupted-download, unsupported-model, and out-of-memory cases fail safely.
5. No AI-provider API key is required and no paid provider fallback occurs unless the user explicitly enables one.
6. Local inference works without internet; online tools correctly report when internet is unavailable.
7. Remote access works only through an authenticated private network path; direct public inference-port access is blocked.
8. Personal chats and files are never added to training data.
9. Android, TypeScript, server security, and agent tool-use tests pass; a signed APK is built and installed for device testing.

## Immediate next engineering task

Integrate a supported llama.cpp Android runtime behind a Capacitor plugin, beginning with model metadata inspection and explicit load/unload/status operations. Do not implement remote networking or claim full JARVIS-like autonomy until local inference, memory behavior, and tool execution are independently tested.


## Runtime implementation reference

Use the upstream [llama.cpp Android guide](https://github.com/ggml-org/llama.cpp/blob/master/docs/android.md) and its `examples/llama.android` project as the primary integration reference. The upstream guide documents GGUF metadata parsing, model loading from app-private storage, and token streaming through Kotlin Flow. It also documents a Termux route for device-side CLI experiments. These are implementation references, not evidence that NOVA's runtime is already integrated.

For the production NOVA app, adapt the inference engine behind a Capacitor plugin and foreground service rather than shipping a separate demo UI. Pin an upstream llama.cpp revision, record its license, and build only the `arm64-v8a` ABI currently configured by this project. Avoid global CPU architecture flags; use upstream runtime feature detection and supported Android build options. Validate the NDK/CMake output in CI before wiring the native library into the APK.
