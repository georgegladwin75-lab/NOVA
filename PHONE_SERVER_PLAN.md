# NOVA In-App Backend Plan

## Goal

NOVA's normal Android operation must not require Termux, a PC, Render, or another hosted NOVA server. The app's own runtime handles its supported API routes. Online model and search providers may still be used when the user configures their own provider keys.

## Current implementation

- `src/core/localApi.ts` is the in-app API boundary.
- `src/core/inAppAgent.ts` contains the agent task loop, tool calling, task polling/cancellation, file generation, and local phone-action proposals.
- `src/services/api.ts` sends requests to the in-app API first. A saved external server is only a fallback for routes that the app does not implement.
- Provider keys are currently read by `src/core/deviceKeys.ts` from WebView local storage. This is device-local storage, but it is not equivalent to Android Keystore-backed encryption; do not describe it as Keystore-secured.
- The native `NovaPhoneServerService` is only a foreground-service foundation. It does not expose a LAN HTTP listener. LAN hosting is not required for the in-app-only goal and must not be presented as complete.
- The optional native llama.cpp runtime is a separate local-model feature. It is not required for the in-app agent to call a configured online provider.

## Security and behavior requirements

- Local API routes must take precedence over any stale external server URL.
- If a route is not implemented locally and no external server is configured, fail clearly rather than silently pretending the route ran.
- Keep provider credentials out of source control and build-time APK constants.
- Sensitive phone actions must remain subject to the app's approval UI and native permission checks.
- Do not expose an unauthenticated LAN listener.
- Do not claim that localStorage is Android Keystore protection.

## Verification

- Run all `npm run test:nova` and `npm run test:security` checks.
- Run the TypeScript/Vite production build.
- Build the ARM64 debug APK with the pinned Android NDK/CMake toolchain.
- Verify the APK exists and record its SHA-256.
- Install and exercise the APK on a physical Android device before calling the full app verified.

## Remaining work

The in-app agent routes exist, but the full API surface must be audited route-by-route. Any feature that still calls an unimplemented server-only endpoint must either be ported into the app with equivalent validation/approval controls or be clearly marked unavailable in phone-only mode. Provider keys should be migrated to Android Keystore-backed storage before claiming hardened credential storage. The foreground-service/LAN server milestone remains separate and incomplete.
