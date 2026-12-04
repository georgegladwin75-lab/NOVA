/**
 * NOVA model benchmark: repeatability and latency only.
 * It deliberately does not claim reasoning/coding quality from a single synthetic prompt.
 */
export const NOVA_BENCHMARK_VERSION = '0.1.0';
const BENCHMARK_PROMPT = 'Reply with exactly this text and nothing else: NOVA_BENCHMARK_OK';

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

export async function runNOVAModelBenchmark({
  models,
  runSample,
  runs = 3,
  now = () => performance.now()
} = {}) {
  if (!Array.isArray(models) || models.length < 1 || models.length > 5) {
    throw new TypeError('Benchmark requires between 1 and 5 model identifiers');
  }
  if (typeof runSample !== 'function') throw new TypeError('A model sample runner is required');
  if (!Number.isInteger(runs) || runs < 1 || runs > 5) {
    throw new RangeError('Benchmark runs must be between 1 and 5');
  }

  const uniqueModels = [...new Set(models.map(value => String(value || '').trim()))];
  if (uniqueModels.length !== models.length || uniqueModels.some(value =>
    !/^ollama:[^\r\n\0]{1,160}$/.test(value)
  )) {
    throw new TypeError('Only unique Ollama model identifiers are accepted');
  }

  const results = [];
  for (const model of uniqueModels) {
    const latenciesMs = [];
    const fingerprints = [];
    let successes = 0;
    for (let index = 0; index < runs; index++) {
      const started = now();
      try {
        const response = await runSample(model.slice(7), BENCHMARK_PROMPT);
        const content = typeof response === 'string' ? response : response?.content;
        const elapsed = Math.max(0, now() - started);
        latenciesMs.push(elapsed);
        if (typeof content === 'string' && content.trim() === 'NOVA_BENCHMARK_OK') {
          successes++;
          fingerprints.push(content.trim().replace(/\s+/g, ' '));
        }
      } catch {
        latenciesMs.push(Math.max(0, now() - started));
      }
    }
    const medianMs = percentile(latenciesMs, 0.5);
    const p95Ms = percentile(latenciesMs, 0.95);
    results.push({
      model,
      requestedRuns: runs,
      successfulRuns: successes,
      successRate: successes / runs,
      medianLatencyMs: medianMs,
      p95LatencyMs: p95Ms,
      repeatableOutput: fingerprints.length === runs && fingerprints.every(value => value === fingerprints[0]),
      measurement: 'latency_and_exact_repeatability_only',
      qualityScore: null
    });
  }
  return {
    version: NOVA_BENCHMARK_VERSION,
    promptType: 'fixed_synthetic_smoke_test',
    storesPromptOrOutput: false,
    results
  };
}
