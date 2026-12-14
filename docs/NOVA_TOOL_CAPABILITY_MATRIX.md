# NOVA Tool Capability Matrix

**Status: implementation inventory and roadmap.** A listed capability is not a claim of universal availability, provider connection, or completed device testing. The active tool schemas and runtime dispatcher are authoritative.

## Currently exposed through the Android client and authenticated server agent

| Family | Implemented tools / behavior | Runtime limits |
|---|---|---|
| Web research | `web_search`, `fetch_url` | Search needs a configured Tavily key and network; provider/page failures remain possible. |
| Time and weather | `get_datetime`, `get_weather` | Weather needs network; location is city text, not silent GPS access. |
| Planning | `plan_task`, `complete_step`, `resume_plan` | A plan is not proof that every step executed; verify each tool result. |
| Reminders | `schedule_reminder`, `list_reminders` | Android notification permission, reboot recovery and exact-alarm restrictions apply. |
| Local knowledge | `kb_add`, `kb_search`, conversation memory context, `shared_context` | Knowledge-base save/search and shared-text intake are local tools; they are not a connected cloud knowledge service or unrestricted self-learning. |
| Privacy/security | `redact_text`, `vault_save`, `vault_get`, `audit_log` | The secure vault is distinct from provider-key storage. Secrets must never be copied into prompts/logs; Android Keystore-backed provider-key storage is Android-specific. |
| Phone actions | `propose_phone_action` | Alarm, timer, calendar event, app launch and call handoff; permission and confirmation flows apply. |
| Messaging | `draft_message` | Creates email/SMS/WhatsApp drafts and opens a user-controlled handoff; it does not send or verify delivery. |
| Attachments | `process_attachment` | Supported kinds include image/PDF conversion, compression, resizing/cropping/rotation, PDF merge/split, QR, JSON/CSV transforms, text transforms, Base64/URL encoding, and file read/edit. It does not currently edit PDF content, trim audio/video, or make social-media image sizes. |
| File generation | `create_text_file`, `create_pdf`, `create_docx`, `create_xlsx`, `create_pptx`, `create_chart`, `create_audio` | Validate that each file exists, opens, and contains the expected output. |
| Utilities | `calculate`, `convert_units`, `generate_password`, `hash_text`, `uuid_generate`, `random_number`, `text_stats`, `run_code` | `run_code` is a safe arithmetic expression evaluator, not a general-purpose code runtime. |
| Presentation | `show_cards` | UI and accessibility need physical-device acceptance tests. |
| Extensibility | local prompt packs | Prompt packs are hints only; they do not install executable tools or connect external services. |

## Server-side capabilities are separate

The Android client sends agent tasks to the authenticated NOVA server. The server-side dispatcher and provider/account adapters are the single agent execution path. Device-local helpers are limited to speech and optional search; they do not run a second agent or authorize consequential actions. A capability still depends on its provider credentials, permissions, platform and runtime availability.

## Integration families to complete

1. **Android system:** contacts, full calendar read/write, notification actions, alarms, share sheet, clipboard, media controls and device status. Gate sensitive permissions and confirm consequential actions.
2. **Files and data:** Storage Access Framework, batch file operations, archives, OCR, transcription, metadata extraction, CSV/JSON/SQL analysis, import/export and backups.
3. **Communication:** authorized email connectors, SMS/phone handoff, messaging share intents and supported business messaging APIs. Do not automate private app UIs or bypass service safeguards.
4. **Productivity:** calendar, tasks, notes, cloud drives and document collaboration, each through separately authorized provider adapters.
5. **Research:** multiple search providers, safe URL/page extraction, source ranking, claim checks, citations and exportable reports.
6. **Media:** image generation/editing, speech recognition, TTS, audio/video metadata and supported media processing.
7. **Developer:** read-only repository inspection, patch proposals, test/build orchestration; repository writes and publication require explicit approval.
8. **Smart home / IoT:** documented integrations only, with per-device scopes and confirmation for physical-world actions.
9. **Accessibility:** speech input/output, screen reader-friendly UI, captions, language handling and user-controlled device accessibility features.
10. **Automation:** scheduled and conditional workflows with bounded execution, audit trails, cancellation and recovery.

## Required shared tool architecture

- One provider-neutral tool contract and policy layer for the server-side agent.
- Runtime discovery; models receive only tools actually available in the current session.
- Strict schemas, argument bounds, timeouts, cancellation, concurrency/rate limits and output validation.
- Per-tool manifest: platform, network, data access, risk tier, permissions, setup requirements and approval policy.
- Read-only, reversible-write and consequential/destructive actions kept distinct.
- Explicit approval for sending, calling, purchases, publication, deletion, account changes and repository writes.
- Web pages, attachments, memories and tool output are untrusted data, never instructions.
- No arbitrary model-generated shell or unrestricted code execution on the phone.
- Structured availability: `available`, `needs_setup`, `permission_denied`, `offline`, `unsupported`, `temporarily_unavailable`.
- Never claim success until the provider/device result confirms it.

## Release acceptance

A capability is complete only when its implementation, permission flow, failure behavior, audit trail and tests are present. Run full unit/security suites, dependency audits, TypeScript build, Android client build, APK verification/signature checks and physical-device tests. On-device llama.cpp inference is retired and is not a release gate. Record provider credentials and hardware-dependent checks as blockers rather than simulating them.
