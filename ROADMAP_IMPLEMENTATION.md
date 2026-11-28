# NOVA implementation roadmap

Product identity: NOVA remains the Android-first assistant. VYRA is the internal intelligence and routing architecture.

This branch is the isolated integration branch for the roadmap. A milestone is not complete merely because files exist; it must pass automated checks and, where relevant, a real Android/device test.

## Delivery stages

| Stage | Scope | Completion evidence |
|---|---|---|
| 1. Cost and provider safety | Free-only provider allowlist, OmniRoute strict-free gate, no paid fallback, quota/error messaging | Unit tests plus provider-routing integration tests |
| 2. Core assistant | Stable chat/task execution, tool loop, progress, cancellation and error recovery | Backend and UI tests |
| 3. Android experience | Chat/HUD, navigation, responsive layouts, permissions and accessibility | Web build plus Android APK build and device checks |
| 4. Voice | Wake word, speech recognition, speech output, interruption and Malayalam/Manglish behavior | Android build and on-device voice test |
| 5. Research | Search, source fetching, source provenance, research history and export | Research fixtures and integration tests |
| 6. File intelligence | Safe parsing and creation for PDF, DOCX, XLSX, PPTX, CSV, JSON, text and common images | Parser fixtures, malformed-file and size-limit tests |
| 7. Memory | User-controlled memory, sensitive-data exclusion, persistence and deletion | Memory unit and privacy tests |
| 8. Integrations | Google and other connectors, least privilege, explicit authorization | Mocked OAuth/API tests and permission review |
| 9. Remote access | Authenticated remote access, device pairing, TLS, rate limits and revocation | Threat-model review and security tests |
| 10. Offline intelligence | Native llama.cpp/Dhīr import, load, inference, resource controls and online/offline routing | Native build, GGUF compatibility and physical-device inference |
| 11. Skills and safety | Risk classification, approval gates, God Mode boundary and audit trail | Adversarial tests and approval-flow tests |
| 12. Companion and Matrix | Windows companion and Matrix bridge, only where secure APIs and platform support permit | Platform-specific builds and integration tests |
| 13. Release hardening | Upgrade-safe signing, migrations, backups, crash recovery and release artifacts | Signed APK verification and regression suite |

## Current verified state

- The branch contains the existing NOVA application, Android project, agent backend, OpenJarvis-derived safety utilities, research/file tools, wake-word integration and Android build workflow.
- Free-only routing policy was added in server/ai-policy.js.
- The agent now uses the free-only policy for its initial model and SENTINEL repair model.
- OpenRouter models are accepted only when their model identifier ends in :free.
- OmniRoute is skipped unless NOVA_OMNIROUTE_FREE_ONLY_CONFIRMED=true is explicitly set by the operator after enabling and verifying strict zero-cost routing in OmniRoute itself.
- Groq, Gemini and Cloudflare are blocked by NOVA's free-only policy. They are not automatic fallbacks.
- Automated policy tests were added in tests/ai-policy.mjs.
- Agent tasks now support cancellation from the app Stop control; cancellation aborts active model requests and stops at tool checkpoints.
- ZIP inspection now limits total archive entries, including entries that are not extracted.
- Quality checks parse-check the server entry point and agent/file-intelligence modules in addition to the web build and security tests.
- GitHub Actions quality checks were added to run the web build, type-check and security/routing tests on pushes to this branch.

## Important limits

A router cannot make paid inference free. Free providers may impose quotas, rate limits, model availability changes or account requirements. The strict policy blocks unknown providers instead of guessing that they are free.

Native inference, persistent background wake-word behavior, remote access, Windows support, Matrix integration and real-world voice quality cannot be certified by a web build alone. They require the relevant native builds, credentials/permissions and device or platform testing.

Do not store API keys, keystore files, OAuth tokens or personal data in source control. Do not enable a paid provider as a fallback.
