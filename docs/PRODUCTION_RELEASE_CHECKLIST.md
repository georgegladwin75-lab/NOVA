# NOVA production release and device acceptance

This checklist reflects the current phone-only Android architecture. It separates automated CI checks, signed release packaging, and evidence that can only come from a real Android device. A green CI run alone is not production acceptance.

## Current architecture and limitations

- The normal Android app routes its supported agent/API requests through the in-app local API. It does not require Termux, a PC, or a separately deployed NOVA HTTP backend for those routes.
- Cloud model inference still requires network access and a configured provider credential. Phone-only API routing does not mean NOVA is fully offline.
- Unsupported API routes fail explicitly; they must not silently fall back to an external server.
- The current agent planning layer provides bounded task plans and progress reporting. It is not proof of autonomous correctness or human-level understanding.
- A separately hosted identity/evidence service is not part of the current phone-only build. Any future remote service must have its own authentication, transport security, retention, and approval design.

## Automated CI gates

The `.github/workflows/nova-phone-only-android.yml` workflow runs on pushes to the configured NOVA development branches and can be started manually.

- [ ] Root JavaScript dependency audit passes at high severity.
- [ ] Agent/server dependency audit passes at high severity.
- [ ] Complete NOVA test suite passes.
- [ ] Security test suite passes.
- [ ] TypeScript/Vite production web build passes.
- [ ] Capacitor Android sync passes.
- [ ] ARM64 Android debug APK assembles successfully.
- [ ] APK artifact exists and SHA-256 is recorded.
- [ ] Artifact is retained and downloadable for the configured retention period.

The current workflow builds the **debug variant** and uploads an artifact named `nova-phone-only-arm64-debug`. It uses Android's generated debug signing key; permanent release-signing credentials are not passed to this workflow. It does not build the Gradle release variant and does not run `apksigner verify` or `zipalign -c` in CI. Do not label this artifact a production release.

## Production release signing

The local `tools/release-android.sh` script builds the phone-only Gradle release variant. It requires these environment variables:

- `NOVA_KEYSTORE_BASE64`: base64-encoded Java keystore.
- `NOVA_KEYSTORE_PASSWORD`: keystore password.
- `NOVA_KEY_ALIAS`: release key alias.
- `NOVA_KEY_PASSWORD`: release key password.

The script runs `npm ci` for both the app and server tool dependencies, audits both dependency trees at high severity, runs the NOVA and security test suites, builds the web app, syncs Capacitor, then runs `assembleRelease`. It verifies the resulting APK using Android `apksigner` and `zipalign`, and prints the SHA-256 hash.

It does **not** require a public HTTPS backend URL, deploy a backend, or build a separate server.

Create a permanent signing key once in a controlled environment and keep a secure offline backup. Example:

```bash
keytool -genkeypair -v -keystore nova-release.jks -alias nova-release \
  -keyalg RSA -keysize 4096 -validity 10000
base64 -w 0 nova-release.jks > nova-release.jks.base64
```

On Windows PowerShell:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("nova-release.jks")) | Set-Content -NoNewline nova-release.jks.base64
```

Export the four required variables in a secure local shell and run:

```bash
export NOVA_KEYSTORE_BASE64="$(cat nova-release.jks.base64)"
export NOVA_KEYSTORE_PASSWORD='...'
export NOVA_KEY_ALIAS='nova-release'
export NOVA_KEY_PASSWORD='...'
tools/release-android.sh
```

Never commit or share the keystore, base64 file, passwords, signing properties, or private keys. Do not paste signing credentials into chat, issues, or build logs. Losing the permanent signing key can prevent future updates from being installed over the existing app.

## Physical-device acceptance

Run these checks on the intended Android phone after the automated implementation work is complete. Record Android version, device model, app version, test date, and pass/fail results. Do not include private prompts, messages, tokens, or personal files in reports.

### Startup, UI, and recovery
- [ ] Fresh install launches without a black screen.
- [ ] App remains usable through repeated foreground/background transitions.
- [ ] Reload/recovery UI works after a simulated render failure where practical.
- [ ] Permission gate and permission status UI render correctly on the phone.
- [ ] Denying a permission does not crash the app; retry and recovery paths are clear.

### Agent and connectivity
- [ ] A simple chat request completes with a configured provider.
- [ ] A multi-step request displays its plan and progress without claiming unverified completion.
- [ ] Provider/network failure is explained clearly and does not leave a task stuck indefinitely.
- [ ] Cancellation stops the task and prevents later unintended actions.
- [ ] Sensitive or outbound actions require explicit approval bound to the exact proposed action.
- [ ] Unsupported routes report unavailable rather than contacting a hidden external backend.
- [ ] Airplane mode behavior is clear: local UI and supported local functions remain available; cloud inference is reported unavailable.

### Attachments and generated files
- [ ] Attach and inspect supported text, code, PDF, image, DOCX, XLSX, and PPTX files.
- [ ] Verify attachment names and content are retained in the correct conversation/task.
- [ ] Verify unsupported or oversized files are rejected with a useful explanation.
- [ ] Create and open supported generated PDF, DOCX, XLSX, PPTX, text, and image-PDF files.
- [ ] Verify Office edits against copies of real sample documents; check that formatting and unrelated content are preserved.
- [ ] Verify PDF extraction/OCR behavior with scanned and text PDFs; Malayalam OCR is not currently established.
- [ ] Confirm unsupported PDF page-content editing and media editing are not presented as available.

### Voice, reminders, and battery
- [ ] Tap-to-talk works and transcript text is inserted into the intended conversation.
- [ ] Test English, Malayalam script, and mixed-language speech; record recognition errors.
- [ ] Verify speech output starts, stops, and recovers after interruption.
- [ ] Confirm no automatic always-on wake-word listening starts in the background.
- [ ] Create, edit, cancel, and receive reminders.
- [ ] Verify reminder delivery after app backgrounding, process termination, and device reboot.
- [ ] Observe battery use during idle, voice use, and longer agent tasks.

### Privacy, security, and resilience
- [ ] Provider credentials remain protected by Android Keystore-backed storage.
- [ ] Logs and crash reports do not expose credentials, personal memories, prompts, or attachment contents.
- [ ] Approval cannot be granted by model output, webpages, attachments, or tool results.
- [ ] App recovers safely from low memory, network loss, and interrupted tasks.
- [ ] User data behavior on app-data deletion and uninstall is understood and documented.

## Release decision

A production release is ready only when the applicable automated gates, permanent release signing checks, and physical-device acceptance items have evidence. A debug APK is a test artifact, not a production deliverable.

The current Android release script builds an APK; it does not establish Play Store policy compliance, independent security certification, model quality, consciousness, or a separately trained NOVA foundation model.
