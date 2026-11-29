# NOVA 14-milestone completion tracker

NOVA remains the Android-first product. VYRA is its internal intelligence and routing architecture.

**Completion rule:** a milestone is not complete just because code exists or CI passes. Required device, account, LAN, or PC integration tests must also pass. Do not merge unfinished work into the stable branch.

## Milestone status

| # | Milestone | Implementation status | Verification still required |
|---|---|---|---|
| 1 | AI Brain | Provider routing, reasoning models, free-only policy, Groq Free-plan opt-in guard | Verify configured provider accounts and live responses |
| 2 | Core Assistant | Chat, search, weather, image/file paths, multilingual responses and task agent | End-to-end feature checks with real requests and files |
| 3 | Voice System | Wake word, speech recognition, Fish Audio online voice and Android TTS offline | Test wake word, Malayalam voice and interruption on device |
| 4 | JARVIS HUD | Animated 2D holographic persona, listening/thinking/speaking states and reduced-motion support | Visual check on the target Android screen |
| 5 | Android Application | Capacitor Android app, native plugins, permanent signing and APK workflow | Install latest signed APK and verify permissions/update path |
| 6 | Cloud & GitHub | Self-hosted Docker/Node backend, GitHub CI and build artifacts; no Render dependency | Start and operate the self-hosted backend on the chosen host |
| 7 | Advanced Intelligence | Vision-capable model routing, Malayalam OCR instructions, reasoning, search and language handling | Test Malayalam OCR against representative images and documents |
| 8 | Advanced Memory | Automatic memory is opt-in; privacy filters and policy tests are present | Verify opt-in/out, editing and deletion behavior end to end |
| 9 | Same-Wi-Fi Access | Local discovery, server address configuration and device authentication | Test discovery and secure connection on a real LAN |
| 10 | Secure Remote Access | HTTPS/self-hosting guidance, per-device tokens, revocation and outbound Matrix access | Test from an external network and verify revocation |
| 11 | Windows Companion | Pairing, status, directory/file reads, approved text-file creation and allowlisted app launch | Install on a real Windows PC; test pairing, approval and path restrictions |
| 12 | Offline AI Engine | Native llama.cpp/Dhīr GGUF import, load, generation, unload and cancellation | Test Dhīr on the target phone for output, Malayalam, memory and heat |
| 13 | MATRIX Protocol | Matrix bot bridge, room/sender allowlists, commands, cancellation and persistent crypto storage option | Configure a dedicated bot account and test live rooms; cross-signing for E2EE remains incomplete |
| 14 | Final VYRA Integration | Central online/offline routing, free-provider restrictions and automatic text fallback to native Dhīr | Run complete online/offline/failure-path tests on the phone |

## Known completion blockers

1. The Android app does not yet package or automatically start the Node backend. The backend must currently run separately on a self-hosted host. This is documented in HOSTING.md.
2. Matrix E2EE is experimental. The current bot SDK crypto provider does not bootstrap cross-signing; keep E2EE disabled until a cross-signing-capable implementation is verified.
3. Windows runtime tests require access to a Windows PC.
4. Dhīr generation, Malayalam quality, memory use and thermal behavior require testing on the target Android phone.
5. Same-Wi-Fi and remote access require real network tests with the backend running.

## Safety and provider rules

- No Render deployment or hosted Render URL.
- No automatic paid-model fallback.
- Groq is skipped unless the operator explicitly confirms the account is on the Free plan and the selected model is allowlisted.
- High-risk tools remain blocked by default. Windows file creation and app launch require an explicit approval in the NOVA app.
- Matrix commands cannot approve phone or Windows actions.
- Keep the stable branch untouched until all required checks and integration tests pass.
