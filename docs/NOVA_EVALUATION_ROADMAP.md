# NOVA evaluation roadmap

**Provider-direction update (2026-12-14):** The Ollama-specific evaluation endpoint and registry are legacy scaffolding. Ollama is no longer the default reasoning provider; the active default order is Groq, Gemini, then OpenRouter. Real-provider capability suites and real-model runs remain pending. Do not treat legacy Ollama probe results as evidence for cloud-provider capabilities.

## Stage 1: Runtime smoke benchmark (implemented)

Measures repeated request success, median/p95 latency, and exact output repeatability for a fixed synthetic prompt. These are operational metrics, not intelligence scores.

## Stage 2: Capability probes (implemented scaffold)

The authenticated Ollama evaluation endpoint probes tool-call formatting and structured JSON separately and records results in the model registry. A single successful probe is evidence of one success, not a guarantee. Vision and context length remain untested unless a future dedicated probe is added.

## Stage 3: Task-suite validation and deterministic scoring (implemented scaffold)

The versioned task evaluation module validates reviewed suites and supports exact text, structural JSON, and exact mock tool-call scoring. Rubric tasks are marked for human review and do not receive an automatic score.

This is a reusable scoring foundation, not yet a complete benchmark corpus. No broad reasoning, coding, factuality, vision, or safety quality suite has been run against a real model.

## Stage 4: Capability-specific suite execution and reporting (implemented scaffold; corpus and real-model runs pending)

The evaluator now supports reasoning, coding, factuality, tool selection, vision, safety, memory, and planning labels; bounded concurrent execution; per-task timeouts; deterministic scoring; and capability-level reports that explicitly distinguish not-tested, execution-failed, and human-review-pending capabilities. Reports do not retain prompts or model outputs. The runner is tested with synthetic fixtures.

This does not mean the quality suites are complete or that any real model passed them. The broad reviewed corpus and real-model runs remain pending. Vision remains untested until a controlled image-input evaluation path exists.

Build reviewed suites for:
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
