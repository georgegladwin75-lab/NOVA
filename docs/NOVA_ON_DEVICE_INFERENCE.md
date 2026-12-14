# NOVA On-Device Inference — Retired / Deferred

Status: **Not part of the current NOVA product direction.** The user chose to stop Dhīr/offline model and native inference work. The Android JNI/Capacitor bridge, GGUF model store, and related native code may remain in the repository as legacy material, but they are not an active feature, are not built by the current Android workflow, and must not be presented as available or release-validated.

NOVA's active direction is a provider-neutral, server-backed agent. The selected provider supplies reasoning; NOVA owns identity, orchestration, tool permissions, memory boundaries, and approval enforcement. This document is retained only as historical implementation context. Do not resume native inference without a new explicit product decision.

## Goal

Run a downloaded GGUF model inside NOVA on Android without sending prompts to a hosted inference provider. Keep the existing server-backed agent as an optional mode; on-device inference must be an explicit selectable runtime until it is stable.

## Selected runtime

Use upstream [llama.cpp](https://github.com/ggml-org/llama.cpp) for the first native GGUF runtime. Its official Android documentation describes an Android Studio binding and an Android NDK cross-compilation path. The project already stores GGUF files in app-private storage and currently targets only `arm64-v8a`, so this is a reasonable first integration target.

Initial upstream revision pinned for the native build workflow:

- Repository: `ggml-org/llama.cpp`
- Commit: `1579b02545274244eb159d204218d8dfab37baf0`
- Upstream version at that revision: `1.1.1`
- Android ABI: `arm64-v8a`
- Android platform: `android-28`
- Initial build intentionally disables KleidiAI and optional backends; acceleration can be evaluated after a portable baseline works.

Official references:
- [llama.cpp Android documentation](https://github.com/ggml-org/llama.cpp/blob/master/docs/android.md)
- [llama.cpp Android build options](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md)
- [llama.cpp Android Studio sample](https://github.com/ggml-org/llama.cpp/tree/master/examples/llama.android)

## Native build requirements

The workflow `.github/workflows/native-android.yml` has successfully built and uploaded the pinned native libraries. The successful output contains `libllama.so`, `libggml.so`, `libggml-base.so`, and `libggml-cpu.so`. The normal Android APK workflow now independently builds the same pinned upstream revision, stages the four shared libraries and upstream headers, and compiles the app's JNI target as part of APK CI. The first APK build with this integration passed on 2026-12-04. The CI artifact contains `libllama.so`, `libggml.so`, `libggml-base.so`, `libggml-cpu.so`, and `libnova_llama_jni.so` for `arm64-v8a`. This verifies packaging and compilation, not successful execution on a phone.

The underlying upstream cross-compile configuration follows this shape:

```sh
cmake -S . -B build-android \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a \
  -DANDROID_PLATFORM=android-28 \
  -DBUILD_SHARED_LIBS=ON \
  -DGGML_NATIVE=OFF \
  -DGGML_OPENMP=OFF \
  -DGGML_LLAMAFILE=OFF \
  -DGGML_BACKEND_DL=OFF \
  -DLLAMA_OPENSSL=OFF \
  -DLLAMA_BUILD_COMMON=OFF \
  -DLLAMA_BUILD_TESTS=OFF \
  -DLLAMA_BUILD_TOOLS=OFF \
  -DLLAMA_BUILD_EXAMPLES=OFF \
  -DLLAMA_BUILD_SERVER=OFF
cmake --build build-android --config Release --target llama --parallel 2
cmake --install build-android --prefix install --config Release
```

Do not add global `-march` flags: upstream notes that these raise the baseline instruction set for all compiled code. Keep runtime CPU feature selection portable. The workflow records the upstream commit and license with the native artifact.

## Integration stages

1. **Native library build:** pinned-source CI build passed. The four required shared libraries and upstream headers are staged into the APK build under `jniLibs/arm64-v8a` and `cpp/include`; the Android APK pipeline successfully compiled the JNI bridge and packaged the app.
2. **JNI bridge:** initial implementation added in `android/app/src/main/cpp/nova_llama_jni.cpp`. It loads a GGUF, formats the prompt using the model chat template, tokenizes, decodes and samples, supports cancellation checks between decode steps, and unloads the model. JavaScript sees only opaque native state managed by the Capacitor plugin.
3. **Capacitor plugin:** initial plugin added as `NovaInferencePlugin`, exposing `getRuntimeStatus`, `loadModel`, `generate`, `cancelGeneration`, and `unloadModel`. Operations are serialized on a background executor, generation is bounded to 256 output tokens, and plugin destruction requests cancellation and unload.
4. **Model validation:** accept only files in NOVA's private model directory, verify GGUF magic and file readability, and show model metadata before load. The recommended Qwen download is pinned to immutable Hugging Face revision `dd26da440ef0330c47919d1ecae0966d24022222` and checked against the SHA-256 published in Hugging Face file metadata before install. Imported GGUF files receive a local fingerprint only; neither path verifies a cryptographic publisher signature.
5. **Chat integration:** The main chat UI exposes explicit Server / This Phone modes. Local mode sends text directly to the native runtime, has no web/tools or image chat, and never silently falls back to a remote provider. Settings exposes model management and a local inference test panel.
6. **Device safety:** begin with a small quantized model and conservative context length. Enforce configurable context and output-token limits, provide cancellation, unload on memory pressure, and warn about heat, battery drain, and long-running inference.
7. **Real-device validation:** still pending. Test cold load, warm generation, repeated prompts, cancellation, background/foreground transitions, low storage, low memory, and thermal throttling on the target phone before claiming device compatibility.

## First model and device test

Use the already implemented Qwen2.5 1.5B Instruct Q4_K_M download as the first smoke-test model. The Settings test panel can pass a stored GGUF to the native loader and run a short local test prompt in the CI-built native-runtime-enabled APK. Start with a 2,048-token context and output capped at 256 tokens; increase only after measuring memory and thermal behavior on the actual device. The APK build is verified; real-phone validation remains pending.

The Realme GT 6 configuration discussed for this project is 16 GB RAM, but that does not mean all RAM is available to NOVA. Android, the UI, native runtime, KV cache, and other apps share memory. No compatibility, speed, or sustained thermal claim is made until a real device test has passed.

## Acceptance criteria

- CI builds the native library reproducibly from a pinned source revision.
- APK contains only the required Android `arm64-v8a` native libraries.
- NOVA can load the downloaded GGUF from private storage and generate a short response entirely on-device.
- Airplane-mode test proves the local generation path does not contact the inference server.
- Cancellation and unload release resources without crashing.
- UI clearly distinguishes local inference from server-backed agent/tool features.
- No user prompts, files, credentials, or device data are added to model training datasets.

## Current boundary

The Android model store can download, import, list, and delete GGUF files. The native libraries, JNI bridge, and Capacitor integration compile and package successfully in Android CI. No real-device generation test has been performed yet. Do not describe on-device inference as device-validated until the model loads, a response is generated, cancellation/unload are stable, and an airplane-mode test confirms that local generation makes no server request.
