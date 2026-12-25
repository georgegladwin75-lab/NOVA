# Reverse API Engineer integration plan

## Decision

Integrate Reverse API Engineer as an optional **PC Companion capability**. Do not embed its Python/Node browser-capture runtime in the Android APK, and do not make NOVA depend on it for ordinary chat, reminders, file work, or public web research.

Upstream project: https://github.com/kalil0321/reverse-api-engineer

## Current NOVA state

The phone-side capability catalogue currently marks `pc-companion` and `computer-use` as planned. The hosted capability catalogue likewise marks `pc-bridge` and `browser-agent` as planned. Device authentication/pairing primitives, signed-request verification, a durable hashed PC credential registry, an authenticated transport boundary, and PC-specific discovery-job assignment have unit-test coverage. The transport and job handlers are still standalone contracts: there is no live HTTP polling endpoint, durable discovery-job queue, trusted local PC identity/session, or browser automation service. Therefore this integration is **not implemented yet**.

## Target architecture

```text
NOVA Android
  |  authenticated, paired-device request
  v
NOVA PC Companion (user's PC)
  |  explicit user-approved discovery job
  v
Reverse API Engineer
  |  browser network observation / HAR / generated client
  v
Local review and validation on PC
  |  sanitized API definition + reviewed client metadata only
  v
NOVA integration registry
  |  allowlisted, permission-scoped invocation
  v
NOVA agent tools
```

The PC Companion is the trust boundary. Reverse API Engineer runs locally on the PC, where the user can see the browser session and approve the target site and capture. The phone does not receive the browser profile, cookies, passwords, access tokens, or raw HAR by default.

## Required implementation phases

### Phase A — PC Companion pairing and transport

- Reuse NOVA's existing device-token and revocation model where practical; do not invent a second uncoordinated identity system.
- Pairing must be initiated and approved by the user on the PC and authenticated from the phone.
- Use TLS for connections beyond loopback. Bind local-only mode to loopback by default; never expose an unauthenticated listener on `0.0.0.0`.
- The signed-request verifier and transport boundary exist as tested modules, but must be mounted only after a trusted PC identity and durable job store are connected.
- Add replay protection, request IDs, bounded payload sizes, rate limits, and device revocation checks.
- Expose only an explicit capability allowlist. Pairing must not imply unrestricted PC control.

### Phase B — Discovery job contract

A discovery request should contain only:
- job ID and requesting paired-device ID;
- target origin (HTTPS by default);
- requested purpose and read/write classification;
- user approval timestamp and expiry;
- optional user-provided non-secret notes.

The PC Companion must show the target origin and requested scope before launching a capture. Do not accept arbitrary shell commands from the phone.

### Phase C — Local capture

- Run Reverse API Engineer in a dedicated, least-privilege PC workspace.
- Require a visible user action to start authenticated browser capture.
- Keep browser profile data, cookies, tokens, HAR files, and raw captures on the PC.
- Do not upload captures to NOVA cloud services or include them in ordinary logs.
- Respect the target site's terms, access controls, and rate limits. Do not bypass CAPTCHA, MFA, paywalls, or other access restrictions.

### Phase D — Client review and import

Generated code is untrusted input. Never execute it automatically.

Before import:
- show source origin, generated language, endpoints, HTTP methods, and data fields;
- detect and reject embedded credentials, cookie headers, and suspicious code;
- parse and normalize the API description rather than evaluating generated source;
- require an explicit user approval for each new connector;
- default to read-only methods; write methods require separate approval at invocation time;
- resolve and validate every outbound destination address, re-check after redirects, and prevent private, loopback, link-local, multicast, or metadata destinations (origin syntax checks alone do not prevent DNS rebinding);
- apply timeouts, response-size limits, rate limits, and audit events;
- allow the user to disable or revoke an imported connector.

Prefer a declarative, schema-validated request definition over running arbitrary generated client code inside the NOVA server.

## Security invariants

1. Pairing is not consent for arbitrary computer control.
2. No raw cookies, passwords, bearer tokens, browser profiles, or unredacted HAR data leave the PC by default.
3. No generated code is automatically executed.
4. No connector is installed or invoked without explicit user approval.
5. Read-only is the default; external state changes require a fresh, scoped approval.
6. Every connector is bound to an approved origin and cannot silently change destination.
7. Connector credentials stay in the PC's local secret store where possible; never place secrets in the phone APK, source control, logs, or capability catalogue.
8. Revocation must stop future jobs and connector calls. Running operations must be cancelled where supported.

## Initial supported scope

The first release should support **manual, user-visible discovery of read-only APIs** on the PC, followed by review and import of a declarative client definition. Do not initially support unattended browsing, arbitrary code execution, automatic login, or write-capable API calls.

## Verification required before marking implemented

- Unit tests for pairing authorization, revocation, replay protection, origin validation, private-network blocking, payload bounds, and approval scope.
- Integration tests proving an unpaired device cannot create or inspect jobs.
- Tests proving raw HAR/cookie/token fields are rejected from phone-to-server import payloads.
- Tests proving generated code is treated as inert text and never evaluated.
- Tests proving write methods cannot run without per-call approval.
- PC and Android end-to-end testing, including disconnect/reconnect and revocation.
- A successful CI build is necessary but does not replace real PC/phone runtime testing.

## Status

**Design and security contracts partially implemented; runtime integration not started.** Signed-request verification is composed with the durable credential registry, and a transport boundary plus PC-specific job assignment/handler contracts are unit-tested. The durable discovery-job journal is now mounted in the phone-facing job routes, with restart-persistence tests. The signed transport boundary and PC-specific job handlers are still not wired into authenticated HTTP polling, and no trusted PC-local identity/session or Windows Companion process exists. The existing capability registries must remain `planned` until durable job persistence, authenticated HTTP polling, local PC approval UI, PC service, secure import path, outbound DNS/redirect protections, and end-to-end tests actually exist.
