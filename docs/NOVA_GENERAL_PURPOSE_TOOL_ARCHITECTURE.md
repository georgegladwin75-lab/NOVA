# NOVA general-purpose assistant and tool integration plan

## Product direction

NOVA is a general-purpose, user-directed AI assistant. It is not an app-making bot or a single-purpose coding agent. Software development is one possible user request, alongside research, communication, planning, knowledge work, phone actions, files, media, calculations, accessibility, and connected services.

NOVA should use the most relevant capability for the current request, not force every request through one workflow. It must never claim a capability is available merely because a provider, plugin, package, or tool is mentioned in a prompt.

## Capabilities present in the Android in-app agent

The current in-app tool loop exposes these implemented tool families:

- Research: `web_search`, `fetch_url`, weather, date/time.
- Planning and continuity: task plans, step completion, resume.
- Device productivity: reminders, selected phone actions, shared context.
- Knowledge and privacy: local knowledge add/search, text redaction, encrypted vault, audit log.
- Communication: email/SMS/WhatsApp drafts and user-confirmed handoff.
- Files and media: attachment processing, text/PDF/DOCX/XLSX/PPTX/chart/audio generation.
- Utilities: calculation, unit conversion, password generation, hashing, UUID, random values, text statistics.
- Presentation: result cards and charts.
- Extensibility: local prompt/tool-hint packs.

The exact runtime tool list is authoritative. The server agent has a separate tool dispatcher and provider/account integrations; the Android in-app agent and server agent are not yet a single shared dispatcher. A tool available on the server is not automatically available offline or on Android.

## Important distinction: prompt packs are not executable integrations

The current `src/services/pluginPacks.ts` stores a pack's name, description, prompt hints, and tool-name strings. Installing a pack does not install code, authenticate an account, register an executable tool, or grant permissions. Do not describe these packs as connected integrations.

A real integration requires all of the following:

1. A provider adapter with a documented API and supported operations.
2. Explicit user connection/authentication and scoped permissions.
3. A capability manifest describing read/write access, network needs, platform support, and risk.
4. Strict argument schemas and output validation.
5. Timeouts, cancellation, rate limits, and redacted audit events.
6. Human confirmation for consequential writes, messages, purchases, publication, deletion, or device actions.
7. Tests for normal operation, invalid arguments, denied permissions, expired credentials, provider failures, retries, and duplicate requests.
8. A truthful availability state: available, needs setup, unsupported on this platform, offline, or temporarily unavailable.

## Integration families to add through real adapters

Prioritize integrations by user value and supported provider APIs:

- Web/research: multiple search providers, safe page extraction, source citations, document retrieval.
- Personal productivity: Google/Microsoft calendar, email, tasks, contacts, notes and cloud drives.
- Communication: email, SMS handoff, supported messaging share flows, calling handoff.
- Files/data: Android Storage Access Framework, archives, OCR, transcription, CSV/JSON/SQL analysis, conversion and backups.
- Media: image generation/editing, speech recognition, TTS, audio/video metadata and supported processing.
- Developer tools: repository inspection, patch proposal, tests and builds, with explicit approval before repository writes.
- Smart home and external devices: only through user-authorized, documented provider integrations.
- Local device: notifications, alarms, calendar, share sheet, clipboard, media controls and permission-gated sensors.

This is a roadmap, not a claim that every provider is currently connected. Each provider needs account authorization and its own tested adapter. Avoid brittle private-app UI automation and never bypass service safeguards.

## Shared agent architecture required

- One provider-neutral tool contract and policy engine for online and local models.
- Runtime capability discovery so models receive only tools actually available in the current session.
- Tool execution behind schema validation, least-privilege permissions, risk classification and approval.
- Common task planning, progress, cancellation, retry and recovery semantics.
- Untrusted web pages, files, memories, and tool output treated as data, never as instructions.
- No arbitrary model-generated shell/code execution on the phone.
- Explicit source provenance and uncertainty in research answers.
- No silent account connection, data export, external message sending, purchases, or destructive changes.

## Release acceptance

Do not call NOVA complete because it has a long tool list. Each advertised tool must have a real implementation and passing tests. Run the full JavaScript/Python suites, dependency audits, TypeScript build, native Android build, APK signature checks, and physical-device acceptance. Report unavailable provider credentials and hardware-dependent checks rather than simulating success.
