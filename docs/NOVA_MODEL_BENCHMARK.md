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


## Authenticated server endpoint

With the NOVA server running and an authorized device token configured, call `POST /api/model/benchmark` with JSON `{"runs":3}`. The `runs` value is optional and must be 1–3. The server benchmarks the configured Ollama model plus up to two registered text-capable Ollama models, sequentially. The route is authenticated and rate-limited as a heavy endpoint.

Example response fields are `successfulRuns`, `successRate`, `medianLatencyMs`, `p95LatencyMs`, and `repeatableOutput`. The benchmark only counts an exact `NOVA_BENCHMARK_OK` response as successful. Failed or incorrect outputs count as unsuccessful. No generated response text is returned or stored.

This endpoint can take time because it performs real inference requests. Use it deliberately rather than polling it.
