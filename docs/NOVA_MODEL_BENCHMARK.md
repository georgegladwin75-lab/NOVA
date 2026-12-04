# NOVA model benchmark v0.1

This module measures repeatability and request latency using a fixed synthetic smoke-test prompt.

## Metrics

- Successful runs and success rate
- Median and p95 latency
- Whether all successful outputs exactly match after whitespace normalization

## Important limits

This is not a reasoning, coding, factuality, safety, or general intelligence benchmark. The fixed prompt is intentionally simple. `qualityScore` is always null; NOVA must not rank model quality using these measurements.

The runner accepts 1–5 unique Ollama model IDs and 1–5 repetitions. It processes models sequentially. It stores neither the prompt nor generated outputs; only aggregate measurements are returned to the caller.

For meaningful quality comparisons, add a separately versioned, reviewed task suite with expected answers, scoring rubrics, source/licence provenance, and safety checks. Never use private conversations or personal files as benchmark or training data.
