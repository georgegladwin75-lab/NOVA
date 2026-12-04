# NOVA On-Device Inference — Implementation Plan

Status: **native inference is not implemented. A manual CI workflow now attempts a pinned Android native-library build; that workflow still needs to pass before its output is considered usable.**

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

The manual workflow `.github/workflows/native-android.yml` checks out the pinned commit, installs Android NDK 27.2.12479018, cross-compiles shared libraries for `arm64-v8a`, checks the installed `libllama.so`, `libggml.so`, and `libggml-base.so`, and uploads a short-lived build artifact. It is deliberately `workflow_dispatch` only: it does not add a long native build to every APK CI run. The first workflow run must be reviewed for actual CMake/install output and any missing runtime dependencies before the libraries are integrated into the APK.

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

1. **Native library build:** manual, pinned-source CI workflow added; first run and dependency verification are pending. Once verified, package only the required shared libraries into the Android app and test APK size/build memory before enabling it in regular APK CI.
2. **JNI bridge:** implement a small native interface for model load, one-shot generation, cancellation, and unload. Keep native pointers behind an opaque session ID; never expose raw pointers to JavaScript.
3. **Capacitor plugin:** expose `getRuntimeStatus`, `loadModel`, `generate`, `cancelGeneration`, and `unloadModel`. Run inference off the UI thread, serialize model access, return bounded errors, and release native resources on lifecycle changes.
4. **Model validation:** accept only files in NOVA's private model directory, verify GGUF magic and file readability, and show model metadata before load. A locally calculated SHA-256 is an integrity fingerprint, not publisher authenticity.
5. **Chat integration:** add an explicit runtime selector (Server / This phone). Do not silently fall back from local inference to a remote provider. Show a clear offline/local status and explain when a feature requires the server.
6. **Device safety:** begin with a small quantized model and conservative context length. Enforce configurable context and output-token limits, provide cancellation, unload on memory pressure, and warn about heat, battery drain, and long-running inference.
7. **Real-device validation:** test cold load, warm generation, repeated prompts, cancellation, background/foreground transitions, low storage, low memory, and thermal throttling on the target phone before marking the runtime available.

## First model and device test

Use the already implemented Qwen2.5 1.5B Instruct Q4_K_M download as the first smoke-test model. Its current downloader stores it but does not run it. Begin with a conservative context size (for example, 2,048 tokens) and short output limits; increase only after measuring memory and thermal behavior on the actual device.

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

The Android model store can download, import, list, and delete GGUF files. The new native build workflow has not yet been verified and is not wired into the APK. There is still no llama.cpp JNI bridge, Capacitor inference plugin, or on-device text generation.
