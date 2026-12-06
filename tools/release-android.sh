#!/usr/bin/env bash
# Build a signed production NOVA Android release APK locally, with the same
# gates the deleted GitHub Actions release workflow enforced:
#   - a real public HTTPS backend origin (required input)
#   - the deployed backend must answer /api/status with online: true
#   - the web app, server and test suites must pass before packaging
#   - npm audit --audit-level=low for both package trees
#   - an explicit signing keystore supplied through environment secrets
#
# This replaces .github/workflows/android-release.yml. It never prints secret
# values and never writes a key into the repository.
#
# Usage:
#   NOVA_KEYSTORE_BASE64=... NOVA_KEYSTORE_PASSWORD=... \
#   NOVA_KEY_ALIAS=... NOVA_KEY_PASSWORD=... \
#   tools/release-android.sh --backend-url https://nova.example.com
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

log() { printf '\n==> %s\n' "$*"; }
fail() { printf 'error: %s\n' "$*" >&2; exit 1; }

BACKEND_URL=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --backend-url) BACKEND_URL="${2:-}"; shift 2 ;;
    --backend-url=*) BACKEND_URL="${1#*=}"; shift ;;
    -h|--help)
      echo "Usage: tools/release-android.sh --backend-url https://nova.example.com"
      exit 0 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

[[ -n "$BACKEND_URL" ]] || fail "--backend-url is required (backend_url)."

log "Validating release configuration"
BACKEND_URL="$BACKEND_URL" node --input-type=module -e '
  const value = process.env.BACKEND_URL || "";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search || url.pathname !== "/" ||
      url.hostname === "ci.invalid" || url.hostname === "localhost" ||
      url.hostname === "127.0.0.1") {
    throw new Error("A real public HTTPS NOVA backend URL is required.");
  }
  console.log("Backend URL format validated:", url.origin);
'

log "Verifying deployed NOVA backend health"
BACKEND_URL="$BACKEND_URL" node --input-type=module -e '
  const base = new URL(process.env.BACKEND_URL).origin;
  const response = await fetch(base + "/api/status", { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("NOVA backend health endpoint returned HTTP " + response.status);
  const body = await response.json();
  if (body?.online !== true) throw new Error("NOVA backend did not report online=true.");
  console.log("NOVA backend health check passed.");
'

for required in NOVA_KEYSTORE_BASE64 NOVA_KEYSTORE_PASSWORD NOVA_KEY_ALIAS NOVA_KEY_PASSWORD; do
  [[ -n "${!required:-}" ]] || fail "missing environment secret $required"
done

log "Building the pinned Android native runtime"
tools/build-llama-android.sh

log "Installing dependencies"
npm ci
npm ci --prefix server

log "Running NOVA test suites"
npm run test:nova
npm run test:security

log "Enforcing dependency audit"
npm audit --audit-level=low
npm audit --prefix server --audit-level=low

log "Building the web application"
VITE_API_BASE_URL="$BACKEND_URL" npm run build

log "Syncing the Android project"
npx cap sync android

log "Preparing release keystore"
NOVA_SIGNING_DIR="$(mktemp -d)"
trap 'rm -rf "$NOVA_SIGNING_DIR"' EXIT
printf '%s' "$NOVA_KEYSTORE_BASE64" | base64 --decode > "$NOVA_SIGNING_DIR/release.jks"
chmod 600 "$NOVA_SIGNING_DIR/release.jks"
[[ -s "$NOVA_SIGNING_DIR/release.jks" ]] || fail "keystore could not be decoded"

log "Building signed release APK"
(
  cd android
  chmod +x gradlew
  NOVA_KEYSTORE_PATH="$NOVA_SIGNING_DIR/release.jks" ./gradlew assembleRelease --no-daemon
)

log "Verifying release APK signature and alignment"
APK="android/app/build/outputs/apk/release/app-release.apk"
[[ -s "$APK" ]] || fail "missing $APK"
BUILD_TOOLS="${ANDROID_HOME:?ANDROID_HOME is required for apksigner/zipalign}/build-tools/36.0.0"
"$BUILD_TOOLS/apksigner" verify --verbose --print-certs "$APK"
"$BUILD_TOOLS/zipalign" -c -v 4 "$APK"
sha256sum "$APK"
ls -lh "$APK"
log "Signed release APK ready: $APK"
