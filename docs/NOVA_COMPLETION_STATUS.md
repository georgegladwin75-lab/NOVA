# NOVA completion status

Updated: 2026-12-14

This document records the current repository state. It does not claim that NOVA is production-ready or that unexecuted tests have passed.

## Active architecture

```text
Android / desktop client
        |
        | authenticated API requests
        v
NOVA Node server
        |
        +-- NOVA Core identity and action policy
        +-- bounded agent planner and task lifecycle
        +-- provider-neutral model adapter
        +-- registered tool dispatcher
        +-- memory privacy and consent policy
        +-- approval tokens, audit history and recovery
```

- The server-side agent is the single agent execution path; the legacy direct `/api/chat` endpoint now returns HTTP 410 and directs clients to `/api/agent`.
- Device-local API helpers are limited to Fish Audio speech and optional Tavily search. They do not run a second agent.
- Default provider order: `groq,gemini,openrouter`. Cloudflare remains opt-in. Providers require their own credentials and may enforce free-tier quotas or charges.
- Ollama remains legacy/explicit-only and is not selected by default.
- Android offline GGUF/llama.cpp inference is retired from the active product direction.

## Security and approval changes

- Every outbound message now enters the explicit confirmation flow. Model-provided `sendNow` flags cannot skip it.
- Every phone action now enters the explicit confirmation flow. Model-provided `runNow` flags cannot skip it.
- Server-issued approval tokens remain bound to the exact action and are single-use.
- Phone actions require master-device authorization and a short-lived action session.
- The local API no longer authorizes drafts or phone actions; these routes must go through the authenticated server.
- Native SMS is called only through the confirmed draft flow. WhatsApp remains a user-controlled compose handoff.

## Build and quota protection

- The Android workflow no longer builds llama.cpp or configures CMake/NDK for that retired runtime.
- The Android APK workflow is manual-dispatch only; automatic push-triggered builds are disabled.
- Regression workflow is also manual-dispatch only.
- No test, web build, Android build, or workflow run was performed as part of the edits recorded in this status.

## Implemented foundations, not yet release-verified

- Agent planning, bounded tool execution, task status/cancellation, provider adapter and source/evidence tracking.
- Draft and phone-action approval journals, replay protection, interrupted-action recovery and metadata-only histories.
- Consent-gated memory extraction with sensitive-data filtering and shared provider configuration.
- Web research, weather/time, file generation and processing, reminders, local knowledge, privacy tools, optional read-only Google integrations and Android device actions.
- Android secure storage and native bridges are present in source, but still require build and physical-device verification.

## Remaining release blockers

1. Configure and verify a reachable authenticated NOVA server. The client cannot run the full agent without it.
2. Configure at least one provider credential and verify actual tool calling, streaming, image handling where supported, and provider failover.
3. Run the complete unit and security suites, TypeScript/Vite build, dependency audits and Android build when the Actions/local-build budget allows.
4. Verify secure-storage migration, permissions, SMS, phone actions, reminders, cancellation, restart recovery and background behavior on a physical Android device.
5. Complete the production release checklist: signing, APK verification/alignment, checksum, backend TLS/authentication, persistent storage, backups, monitoring and retention.
6. Implement additional integrations only through explicit provider adapters and permission/approval contracts. The capability matrix lists the remaining integration families; listed ideas are not active capabilities.

## Completion rule

NOVA is not complete merely because the source changes are committed. A milestone is complete only after its implementation, failure handling, tests, security checks and applicable device/provider verification have evidence. Do not claim a build, test, deployment, send, or device action succeeded unless its actual result confirms success.
