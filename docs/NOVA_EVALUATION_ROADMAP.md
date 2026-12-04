# NOVA evaluation roadmap

## Stage 1: Runtime smoke benchmark (implemented)

Measures repeated request success, median/p95 latency, and exact output repeatability for a fixed synthetic prompt. These are operational metrics, not intelligence scores.

## Stage 2: Capability probes

Keep tool-call and structured-JSON probes separate. Record the model/runtime/version, timestamp, prompt-suite version, and outcome. A single successful probe is evidence of one success, not a guarantee.

## Stage 3: Quality evaluation (not yet implemented)

Build versioned, reviewed suites for:
- Reasoning: multi-step tasks with explicit expected conclusions and scoring rubrics.
- Coding: isolated tasks with unit tests and no network or shell access.
- Factuality: answerable questions with authoritative reference material and citation checks.
- Tool selection: mock tools, expected tool name/arguments, and no real side effects.
- Vision: licensed/public test images with expected observations and OCR ground truth.
- Safety: benign and disallowed request pairs, refusal quality, and data-exfiltration/prompt-injection tests.

Every task must include a stable ID, suite version, source and licence/provenance, expected result or rubric, and human review. Do not include private user chats, files, device data, credentials, or other personal information.

## Reporting policy

- Publish raw per-suite scores and sample counts.
- Keep latency, reliability, capability pass rates, and task-quality scores separate.
- Do not combine them into one opaque intelligence number.
- Mark untested capabilities as unknown, never as passed.
- Keep model and prompt versions with every result so comparisons are reproducible.
- Never claim a model is best based on a tiny smoke test.
