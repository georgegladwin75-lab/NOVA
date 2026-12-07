#!/usr/bin/env bash
# Cross-compile the pinned llama.cpp runtime for Android arm64-v8a and stage the
# shared libraries, headers and licence into the Capacitor Android project.
#
# This replaces the native build steps that used to live in the GitHub Actions
# workflows (native-android.yml / android-ci.yml), so an APK can be built on a
# normal machine without any CI service.
#
# Requirements: git, cmake (3.22+), Android NDK 27.2.12479018 (or set ANDROID_NDK /
# ANDROID_NDK_HOME / ANDROID_HOME).
#
# Usage: tools/build-llama-android.sh
set -euo pipefail

LLAMA_CPP_COMMIT="${LLAMA_CPP_COMMIT:-1579b02545274244eb159d204218d8dfab37baf0}"
LLAMA_CPP_REPO="${LLAMA_CPP_REPO:-https://github.com/ggml-org/llama.cpp.git}"
ANDROID_NDK_VERSION="${ANDROID_NDK_VERSION:-27.2.12479018}"
ANDROID_ABI="${ANDROID_ABI:-arm64-v8a}"
ANDROID_PLATFORM="${ANDROID_PLATFORM:-android-28}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LLAMA_DIR="${LLAMA_CPP_DIR:-$REPO_ROOT/third_party/llama.cpp}"
BUILD_DIR="$LLAMA_DIR/build-nova-android"
INSTALL_DIR="$LLAMA_DIR/nova-install"
JNI_DIR="$REPO_ROOT/android/app/src/main/jniLibs/$ANDROID_ABI"
INCLUDE_DIR="$REPO_ROOT/android/app/src/main/cpp/include"
LICENSE_DIR="$REPO_ROOT/android/app/src/main/assets/licenses"

log() { printf '\n==> %s\n' "$*"; }
fail() { printf 'error: %s\n' "$*" >&2; exit 1; }

resolve_ndk() {
  if [[ -n "${ANDROID_NDK:-}" ]]; then printf '%s' "$ANDROID_NDK"; return; fi
  if [[ -n "${ANDROID_NDK_HOME:-}" ]]; then printf '%s' "$ANDROID_NDK_HOME"; return; fi
  if [[ -n "${ANDROID_HOME:-}" && -d "$ANDROID_HOME/ndk/$ANDROID_NDK_VERSION" ]]; then
    printf '%s' "$ANDROID_HOME/ndk/$ANDROID_NDK_VERSION"; return
  fi
  printf ''
}

NDK_PATH="$(resolve_ndk)"
[[ -n "$NDK_PATH" ]] || fail "Android NDK $ANDROID_NDK_VERSION not found. Set ANDROID_NDK, ANDROID_NDK_HOME or ANDROID_HOME."
TOOLCHAIN="$NDK_PATH/build/cmake/android.toolchain.cmake"
[[ -f "$TOOLCHAIN" ]] || fail "NDK toolchain file missing: $TOOLCHAIN"
command -v cmake >/dev/null 2>&1 || fail "cmake is required."

if [[ ! -d "$LLAMA_DIR/.git" ]]; then
  log "Cloning pinned llama.cpp into $LLAMA_DIR"
  mkdir -p "$(dirname "$LLAMA_DIR")"
  git clone --filter=blob:none "$LLAMA_CPP_REPO" "$LLAMA_DIR"
fi

log "Checking out llama.cpp $LLAMA_CPP_COMMIT"
git -C "$LLAMA_DIR" fetch --depth 1 origin "$LLAMA_CPP_COMMIT"
git -C "$LLAMA_DIR" checkout --force "$LLAMA_CPP_COMMIT"
[[ "$(git -C "$LLAMA_DIR" rev-parse HEAD)" == "$LLAMA_CPP_COMMIT" ]] || fail "llama.cpp revision mismatch."
[[ -s "$LLAMA_DIR/LICENSE" ]] || fail "llama.cpp LICENSE is missing; the APK must ship its notice."
echo "llama.cpp revision: $(git -C "$LLAMA_DIR" rev-parse HEAD)"
sha256sum "$LLAMA_DIR/LICENSE"

log "Configuring arm64-v8a shared libraries"
cmake -S "$LLAMA_DIR" -B "$BUILD_DIR" \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE="$TOOLCHAIN" \
  -DANDROID_ABI="$ANDROID_ABI" \
  -DANDROID_PLATFORM="$ANDROID_PLATFORM" \
  -DBUILD_SHARED_LIBS=ON \
  -DGGML_NATIVE=OFF \
  -DGGML_OPENMP=OFF \
  -DGGML_LLAMAFILE=OFF \
  -DGGML_CPU_KLEIDIAI=OFF \
  -DGGML_BACKEND_DL=OFF \
  -DLLAMA_OPENSSL=OFF \
  -DLLAMA_BUILD_COMMON=OFF \
  -DLLAMA_BUILD_TESTS=OFF \
  -DLLAMA_BUILD_TOOLS=OFF \
  -DLLAMA_BUILD_EXAMPLES=OFF \
  -DLLAMA_BUILD_SERVER=OFF \
  -DLLAMA_BUILD_APP=OFF \
  -DLLAMA_BUILD_MTMD=OFF \
  -DLLAMA_TOOLS_INSTALL=OFF

log "Building llama and the required GGML libraries"
cmake --build "$BUILD_DIR" --config Release --target llama --parallel 2
cmake --install "$BUILD_DIR" --prefix "$INSTALL_DIR"

log "Staging native runtime into the Android project"
mkdir -p "$JNI_DIR" "$INCLUDE_DIR" "$LICENSE_DIR"
cp "$INSTALL_DIR/lib/"*.so "$JNI_DIR/"
cp "$INSTALL_DIR/include/"*.h "$INCLUDE_DIR/"
cp "$LLAMA_DIR/LICENSE" "$LICENSE_DIR/LLAMA_CPP_LICENSE"

for required_lib in llama ggml ggml-base ggml-cpu; do
  [[ -s "$JNI_DIR/lib$required_lib.so" ]] || fail "missing $JNI_DIR/lib$required_lib.so"
done
[[ -s "$INCLUDE_DIR/llama.h" ]] || fail "missing $INCLUDE_DIR/llama.h"

sha256sum "$JNI_DIR/"*.so
log "Native runtime ready. Next: npx cap sync android && cd android && ./gradlew assembleDebug"
