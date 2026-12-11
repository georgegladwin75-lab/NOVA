# NOVA production release and device acceptance

This checklist separates automated repository checks from evidence that requires a real deployment, signing key, or physical Android device. A green CI run alone is not production acceptance.

## Automated release gates

- [ ] Root and server dependency audits report zero vulnerabilities at low severity or above.
- [ ] Python training-data validation tests pass.
- [ ] Complete NOVA unit suite passes.
- [ ] Security unit suite passes.
- [ ] Web application TypeScript/Vite production build passes.
- [ ] Android arm64-v8a native llama.cpp libraries compile from the pinned upstream revision.
- [ ] Release APK is signed with the project's permanent release key.
- [ ] `apksigner verify --verbose --print-certs` succeeds.
- [ ] `zipalign -c -v 4` succeeds.
- [ ] Release artifact SHA-256 is recorded and the artifact is retained.

## Release signing configuration

`.github/workflows/android-build.yml` currently runs on pushes to `nova-unified` and on manual dispatch. It builds and publishes an **unsigned debug APK only**; it does not produce a production release. A production release must be built with `tools/release-android.sh` in a controlled environment. It needs a real public HTTPS backend URL and these environment secrets:

- `NOVA_KEYSTORE_BASE64`: base64-encoded Java keystore file.
- `NOVA_KEYSTORE_PASSWORD`: keystore password.
- `NOVA_KEY_ALIAS`: release key alias.
- `NOVA_KEY_PASSWORD`: release key password.

Create the permanent signing key once in a controlled environment and keep at least one secure offline backup. Example (run locally; choose your own strong passwords and keep them in a password manager):

```bash
keytool -genkeypair -v -keystore nova-release.jks -alias nova-release \
  -keyalg RSA -keysize 4096 -validity 10000
base64 -w 0 nova-release.jks > nova-release.jks.base64
```

On Windows PowerShell, encode the keystore with:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("nova-release.jks")) | Set-Content -NoNewline nova-release.jks.base64
```

Export them in your shell (never commit them) and run the release script:

```bash
export NOVA_KEYSTORE_BASE64="$(cat nova-release.jks.base64)"
export NOVA_KEYSTORE_PASSWORD='...'
export NOVA_KEY_ALIAS='nova-release'
export NOVA_KEY_PASSWORD='...'
tools/release-android.sh --backend-url https://nova.example.com
```

The script validates the backend origin, requires `/api/status` to report `online: true`, runs the dependency audits and test suites, builds the pinned arm64-v8a llama.cpp runtime with `tools/build-llama-android.sh`, and then compiles, signs and verifies the release APK.

Keep the original `.jks` and passwords securely backed up. Losing the signing key can prevent future updates from being installed over the existing app. Never commit the keystore, base64 file, passwords, signing properties, or private keys. Do not paste them into chat, issues, build logs, or source files. The release script intentionally fails if signing material is absent.

The backend must be deployed and reachable over HTTPS before release. Configure authentication, TLS, rate limits, monitoring, backups, retention, and server-side approval enforcement independently. The APK build does not deploy or secure the backend.

## Known pre-release security work

- Android provider credentials and the server access token now use `NovaSecureStoragePlugin`, which encrypts values with AES-GCM and an Android Keystore key. The app migrates legacy WebView values during secure-storage initialization. This implementation still requires a successful Android build and device tests covering first install, migration, overwrite, deletion, app restart, and recovery from a Keystore/decryption error.
- Browser/web builds use a local-storage fallback; those values are not encrypted at rest. Do not describe the web fallback as Android Keystore-protected.
- `src/services/privacyVault.ts` remains a separate passphrase-derived AES-GCM vault and is not part of this native storage path.
- Do not mark the release-ready checkbox until native secret-storage migration is verified on a physical device, authorization tests pass, dependency audits pass, the signed APK is verified, backend deployment checks pass, and physical-device acceptance is complete.

## Physical-device acceptance — Realme GT 6

Run these tests on the intended phone using the signed release APK. Record Android version, app version, model identifier, test date, and observed results. Do not include personal chat content, tokens, or private model prompts in issue reports.

- [ ] Fresh install and upgrade install both work.
- [ ] App launches, navigates, and survives background/foreground transitions.
- [ ] Backend URL configuration persists and invalid URLs are rejected.
- [ ] Server mode connects to the intended HTTPS NOVA backend; authentication failures are handled safely.
- [ ] Local model download resumes after interruption and rejects insufficient storage.
- [ ] Model integrity metadata is displayed accurately; a locally computed SHA-256 fingerprint is not represented as publisher authenticity.
- [ ] Local inference loads, generates, cancels, unloads, and recovers from malformed or unsupported models.
- [ ] Airplane mode confirms local inference remains local and there is no silent server fallback.
- [ ] Local inference does not unexpectedly invoke network tools or external actions.
- [ ] Long-running inference is tested while monitoring device temperature, battery drain, memory pressure, and responsiveness.
- [ ] Thermal throttling, low-memory conditions, app process death, and device restart do not corrupt model files or user data.
- [ ] Permission prompts are contextual; denied permissions do not crash the app.
- [ ] Human approval is required for consequential actions; cancellation and uncertain outcomes do not trigger automatic retries.
- [ ] Logs, crash reports, and analytics do not expose prompts, personal memories, credentials, or message contents.
- [ ] Uninstall/reinstall and app-data deletion behave as documented.

## Release decision

A release is production-ready only after every automated gate and applicable device/deployment acceptance item is evidenced. A debug APK or unsigned release APK is not a production deliverable.

This script currently builds an arm64-v8a APK. It does not establish Play Store policy compliance, independent security certification, model quality, consciousness, or a separately trained NOVA foundation model.
