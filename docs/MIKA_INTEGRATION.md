# NOVA native Android integration

NOVA is being rebuilt on Mika 0.1.52's native Kotlin/Compose Android foundation.
The exact upstream source is pinned to commit
f7056491cd4aab979fd0e3837710d3d11613b444.

## Build strategy

The upstream source is fetched at build time rather than copied into this
repository. This avoids committing a 135 MB ZIP and preserves a reproducible
source pin. tools/novaize_mika.py applies NOVA-specific changes before Gradle
builds the app.

The Android application ID is com.nova.assistant. The internal Kotlin
namespace remains com.wangzan101.mika until a full package refactor can be
tested safely.

## NOVA-specific changes

- NOVA app identity, launcher label and assistant default name.
- Groq and other online providers remain available.
- Local LLM provider presets (Ollama and LM Studio) are removed.
- Mika's default payment-only approval policy is replaced: outward, irreversible
  and unknown-risk actions require a one-time approval. Such actions are denied
  for unattended or non-UI task origins.
- The system prompt instructs NOVA to request approval before sending,
  submitting, publishing, deleting, overwriting, changing settings, or granting
  broad permissions.
- The build uses the existing NOVA application ID and configured NOVA signing
  keystore, so a correctly signed build can update an existing NOVA app.

## Build output

The workflow runs core and Android unit tests, builds the release ARM64 APK,
verifies its signature, and uploads it as the NOVA-1.0.0-ARM64 artifact.

A successful compile is not a full device acceptance test. Accessibility
control, phone permissions, Groq setup, voice, browser automation, memory,
file export, and approval flows still need real-device validation.
