#!/usr/bin/env bash
# Build and verify a signed, phone-only NOVA Android release APK.
# No public backend URL is required: the agent API runs inside the app.
#
# Required environment:
#   NOVA_KEYSTORE_BASE64, NOVA_KEYSTORE_PASSWORD, NOVA_KEY_ALIAS, NOVA_KEY_PASSWORD
#
# Usage:
#   tools/release-android.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

log() { printf '\n==> %s\n' "$*"; }
fail() { printf 'error: %s\n' "$*" >&2; exit 1; }

for required in NOVA_KEYSTORE_BASE64 NOVA_KEYSTORE_PASSWORD NOVA_KEY_ALIAS NOVA_KEY_PASSWORD; do
  [[ -n "${!required:-}" ]] || fail "missing environment secret $required"
done

log "Installing app dependencies"
npm ci
npm ci --prefix server

log "Auditing JavaScript dependencies"
npm audit --audit-level=high
npm audit --prefix server --audit-level=high

log "Running NOVA tests"
npm run test:nova
npm run test:security

log "Building the phone-only web application"
unset VITE_API_BASE_URL
npm run build

log "Syncing the Android project"
npx cap sync android

log "Preparing release keystore"
NOVA_SIGNING_DIR="$(mktemp -d)"
trap 'rm -rf "$NOVA_SIGNING_DIR"' EXIT
printf '%s' "$NOVA_KEYSTORE_BASE64" | base64 --decode > "$NOVA_SIGNING_DIR/release.jks"
chmod 600 "$NOVA_SIGNING_DIR/release.jks"
[[ -s "$NOVA_SIGNING_DIR/release.jks" ]] || fail "keystore could not be decoded"

log "Building signed phone-only release APK"
(
  cd android
  chmod +x gradlew
  NOVA_KEYSTORE_PATH="$NOVA_SIGNING_DIR/release.jks" \
  NOVA_KEYSTORE_PASSWORD="$NOVA_KEYSTORE_PASSWORD" \
  NOVA_KEY_ALIAS="$NOVA_KEY_ALIAS" \
  NOVA_KEY_PASSWORD="$NOVA_KEY_PASSWORD" \
    ./gradlew assembleRelease --no-daemon
)

log "Verifying release APK signature and alignment"
APK="android/app/build/outputs/apk/release/app-release.apk"
[[ -s "$APK" ]] || fail "missing $APK"
BUILD_TOOLS="${ANDROID_HOME:?ANDROID_HOME is required for apksigner/zipalign}/build-tools/36.0.0"
"$BUILD_TOOLS/apksigner" verify --verbose --print-certs "$APK"
"$BUILD_TOOLS/zipalign" -c -v 4 "$APK"
sha256sum "$APK"
ls -lh "$APK"
log "Signed phone-only APK ready: $APK"
