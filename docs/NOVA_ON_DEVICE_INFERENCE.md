# NOVA On-Device Inference — Implementation Plan

Status: **planned; native inference is not implemented yet.**

## Goal

Run a downloaded GGUF model inside NOVA on Android without sending prompts to a hosted inference provider. Keep the existing server-backed agent as an optional mode; on-device inference must be an explicit selectable runtime until it is stable.

## Selected runtime

Use upstream [llama.cpp](https://github.com/ggml-org/llama.cpp) for the first native GGUF runtime. Its official Android documentation describes an Android Studio binding and an Android NDK cross-compilation path. The project already stores GGUF files in app-private storage and currently targets only `arm64-v8a`, so this is a reasonable first integration target.

Official references:
- [llama.cpp Android documentation](https://github.com/ggml-org/llama.cpp/blob/master/docs/android.md)
- [llama.cpp Android build options](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md)
- [llama.cpp Android Studio sample](https://github.com/ggml-org/llama.cpp/tree/master/examples/llama.android)

## Native build requirements

Build and package a pinned upstream llama.cpp revision for Android `arm64-v8a` using the Android NDK CMake toolchain. The current upstream cross-compile guidance includes:

```sh
cmake -S . -B build-android \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a \
  -DANDROID_PLATFORM=android-28 \
  -DGGML_CPU_KLEIDIAI=ON \
  -DGGML_NATIVE=OFF \
  -DGGML_OPENMP=OFF \
  -DGGML_LLAMAFILE=OFF \
  -DLLAMA_OPENSSL=OFF

cmake --build build-android --config Release --parallel
cmake --install build-android --prefix install --config Release
```

Do not add global `-march` flags: upstream notes that these raise the baseline instruction set for all compiled code. Keep runtime CPU feature selection portable. Pin the upstream source revision and record its license before enabling automated builds; do not build from an unpinned moving branch.

## Integration stages

1. **Native library build:** add a reproducible CI job that checks out the pinned llama.cpp revision, builds only the Android shared libraries needed by the JNI bridge, and archives the native outputs. Track build time and peak memory before making it part of every APK build.
2. **JNI bridge:** implement a small native interface for model load, one-shot generation, cancellation, and unload. Keep native pointers behind an opaque session ID; never expose raw pointers to JavaScript.
3. **Capacitor plugin:** expose `getRuntimeStatus`, `loadModel`, `generate`, `cancelGeneration`, and `unloadModel`. Run inference off the UI thread, serialize model access, return bounded errors, and release native resources on lifecycle changes.
4. **Model validation:** accept only files in NOVA's private model directory, verify GGUF magic and file readability, and show model metadata before load. A locally calculated SHA-256 is an integrity fingerprint, not publisher authenticity.
5. **Chat integration:** add an explicit runtime selector (Server / This phone). Do not silently fall back from local inference to a remote provider. Show a clear offline/local status and explain when a feature requires the server.
6. **Device safety:** begin with a small quantized model and conservative context length. Enforce configurable context and output-token limits, provide cancellation, unload on memory pressure, and warn about heat, battery drain, and long-running inference.
7. **Real-device validation:** test cold load, warm generation, repeated prompts, cancellation, background/foreground transitions, low storage, low memory, and thermal throttling on the target phone before marking the runtime available.

## First model and device test

Use the already implemented Qwen2.5 1.5B Instruct Q4_K_M download as the first smoke-test model. Its current downloader stores it but does not run it. Begin with a conservative context size (for example, 2,048 tokens) and short output limits; increase only after measuring memory and thermal behavior on the actual device.

The user's Realme GT 6 is reported as 16 GB RAM, but that does not mean all RAM is available to NOVA. Android, the UI, native runtime, KV cache, and other apps share memory. No compatibility, speed, or sustained thermal claim is made until a real device test has passed.

## Acceptance criteria

- CI builds the native library reproducibly from a pinned source revision.
- APK contains only the required Android `arm64-v8a` native libraries.
- NOVA can load the downloaded GGUF from private storage and generate a short response entirely on-device.
- Airplane-mode test proves the local generation path does not contact the inference server.
- Cancellation and unload release resources without crashing.
- UI clearly distinguishes local inference from server-backed agent/tool features.
- No user prompts, files, credentials, or device data are added to model training datasets.

## Current boundary

This document is a plan, not an implementation claim. The current Android model store can download, import, list, and delete GGUF files. It does **not** yet include llama.cpp, a JNI inference bridge, or on-device text generation.
