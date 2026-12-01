# NOVA Android foundation: Mika 0.1.52

## Source pin

- Upstream: https://github.com/wangzan101/Mika
- Version supplied for review: 0.1.52
- APK build source revision: `f7056491cd4aab979fd0e3837710d3d11613b444`
- License: Apache License 2.0 (retain the upstream LICENSE and NOTICE and mark modified files when redistributing).

## Integration direction

NOVA will use Mika's native Android architecture as the phone-capability foundation, rather than trying to copy Mika's Kotlin code into NOVA's existing Capacitor/React Android shell. Mika is a two-module Gradle project (`:app` and `:core`) with a Kotlin/Compose Android app and a substantial native phone/task runtime. The existing NOVA app is a Capacitor 8 / React / TypeScript app, so direct source-file copying is not a compatible integration strategy.

The intended product remains NOVA:
- Keep NOVA branding and assistant identity.
- Keep online AI as the default; no Dhīr or offline LLM chat.
- Preserve NOVA's Groq/provider and backend/tool capabilities where useful.
- Reuse selected Mika native phone-control, task lifecycle, browser, file, voice, and memory components after dependency and security review.
- Require explicit user approval for sending messages, deleting or overwriting data, purchases, submissions, and other consequential actions.
- Do not bring across broad permissions or optional services unless a NOVA feature needs them.
- Do not use Render.

## Integration safeguards

1. Work only on the isolated `integration/mika-android-foundation` branch until a finished build is reviewed.
2. Pin the exact upstream source revision; do not silently track upstream's moving default branch.
3. Preserve Apache-2.0 and NOTICE attribution.
4. Review every permission, exported component, accessibility capability, network endpoint, and data-export path before enabling it.
5. Do not copy Mika's default action-approval policy unchanged; NOVA's stricter approval policy takes precedence.
6. Keep the existing NOVA branch unchanged.
7. Do not call an intermediate Mika-only APK a finished NOVA APK.

## First milestone

Run the supplied Mika revision's unit tests and Android debug build in GitHub Actions. This validates the upstream Android foundation before any branding or NOVA integration changes. It is a build check only, not the final NOVA application.
