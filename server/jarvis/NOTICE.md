# Notice: code derived from OpenJarvis

Parts of NOVA's security layer are derived from **OpenJarvis**
(https://github.com/open-jarvis/OpenJarvis), licensed under the **Apache License, Version 2.0**.
The full license text is in `THIRD_PARTY_LICENSES/OpenJarvis-LICENSE.txt`.

| NOVA file | Derived from (OpenJarvis) | What was changed |
|---|---|---|
| `injection-scanner.js` | `src/openjarvis/security/injection_scanner.py` | Rewritten in JavaScript. All 11 original patterns kept. Two patterns added. A function that removes dangerous text was added. |
| `secret-scanner.js` | `src/openjarvis/security/scanner.py` (SecretScanner) | Rewritten in JavaScript. Original patterns kept. Patterns for Groq, Google, OpenRouter, Tavily keys, bearer tokens and NOVA device keys added. The PII scanner was not ported. |
| `rate-limiter.js` | `src/openjarvis/security/rate_limiter.py` | Rewritten in JavaScript. Limits expressed per minute, clock can be replaced for tests. |
| `audit-log.js` | `src/openjarvis/security/audit.py` (hash-chained log) | Rewritten in JavaScript. Stored as an append-only JSON-lines file. Secrets are redacted before writing. File rotates when large. |

`guard.js` and `access.js` are original NOVA code that use the ideas above. They contain no OpenJarvis code.
These files are modified versions and are not the original OpenJarvis files.
