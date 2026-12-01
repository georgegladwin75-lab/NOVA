# NOVA Phone-Hosted Server Plan

## Target device

Realme GT 6, 16GB RAM / 512GB storage. Android remains the primary host. The phone is not assumed to run a 7B model continuously.

## Current repository facts

- The Android client is a native Kotlin/Jetpack Compose app built from the pinned Mika source, transformed to application ID com.nova.assistant.
- The current backend is Node.js/Express (server.js and server/agent.js).
- The Android manifest currently declares internet, camera, and microphone permissions; it does not yet declare a NOVA server foreground service.
- The current backend requires a server-side NOVA_TOKEN unless the explicitly local-only no-token mode is selected. Do not package provider keys or the master token in the APK.
- The APK does not bundle a Node.js runtime. The existing Express server cannot be assumed to run inside the app unchanged.

## Target architecture

1. Android foreground service — user-started, persistent notification, explicit Stop action, lifecycle handling, and clear status in the app.
2. Embedded phone API host — a small Android-native HTTP service bound to the local network only after the user enables it. It must expose a minimal health/status endpoint first; do not expose the full agent API until authentication, request validation, and action authorization are implemented.
3. NOVA agent integration — reuse existing agent/tool logic where technically possible. Do not fork or silently replace the current server security checks.
4. Model runtime — separate optional component. Start with no local 7B assumption; benchmark a small quantized model first. Keep model execution isolated from the API service so it can be disabled when memory or thermal pressure is high.
5. Remote access — LAN access first. For access outside the home network, prefer a private VPN/tunnel with device identity. Do not expose an unauthenticated HTTP port through router port-forwarding.

## Security requirements

- Never bind a public listener by default.
- Generate device-specific credentials; store secrets using Android Keystore-backed storage.
- Require authentication for every non-health endpoint and apply rate limits.
- Do not expose the master token to the WebView or JavaScript bundle.
- Phone actions remain local and permission-gated. Cloud/model requests are proposals, not authorization.
- Require user confirmation for sensitive actions.
- Use TLS or a private authenticated tunnel for traffic leaving the device.
- Provide a visible Stop control and stop the foreground service when the user disables phone-server mode.
- Avoid broad storage, accessibility, SMS, contacts, or location permissions unless a specific approved feature needs them.

## Implementation milestones

### Milestone 1 — Native service foundation
- Add Android foreground-service declaration and notification channel.
- Start/stop only from an explicit user action.
- Show a persistent notification while active.
- Add unit/build checks and verify Android target-SDK foreground-service requirements.

### Milestone 2 — Authenticated LAN health endpoint
- Add a minimal health endpoint bound to the LAN interface only while enabled.
- Pair clients explicitly; never use a hard-coded shared password.
- Add tests for unauthorized requests, stop behavior, and network binding.
- Do not expose agent tools at this milestone.

### Milestone 3 — Agent bridge
- Select and implement a supported way to host/reuse the Node agent runtime on Android, or port a deliberately small API boundary to native Android.
- Preserve the existing tool approval, audit, rate-limit, and secret-redaction controls.
- Verify tool schemas against the actual server registry.

### Milestone 4 — Model experiments
- Benchmark small quantized models on the Realme GT 6.
- Record memory use, tokens/second, temperature, battery impact, and sustained runtime.
- Only attempt 7B inference after small-model benchmarks; do not promise continuous 7B service.

### Milestone 5 — Private remote access
- Add private VPN/tunnel support and device revocation.
- No public port-forwarding or unauthenticated endpoint.

## Acceptance criteria

- Service starts only after the user explicitly enables it.
- Notification remains visible while the service runs.
- Stop action shuts down listeners and releases resources.
- Health endpoint is unavailable while stopped.
- Unpaired devices cannot access protected endpoints.
- No provider key, master token, or device secret is embedded in the APK.
- Android build and automated tests pass before an APK is described as ready.

## Current status

The reproducible build transformation now injects a native Kotlin foreground-service foundation and manifest declaration. It intentionally opens no socket and exposes no API yet. A user-facing Settings toggle, authenticated LAN health endpoint, pairing flow, agent bridge, and model runtime remain unimplemented and untested.