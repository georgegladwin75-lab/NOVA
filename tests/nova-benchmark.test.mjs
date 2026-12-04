import assert from 'node:assert/strict';
import {
  NOVA_BENCHMARK_VERSION,
  runNOVAModelBenchmark
} from '../server/nova-benchmark.js';

assert.equal(NOVA_BENCHMARK_VERSION, '0.1.0');

let tick = 0;
const result = await runNOVAModelBenchmark({
  models: ['ollama:small:latest'],
  runs: 3,
  now: () => tick += 12,
  runSample: async (model, prompt) => {
    assert.equal(model, 'small:latest');
    assert.match(prompt, /NOVA_BENCHMARK_OK/);
    return 'NOVA_BENCHMARK_OK';
  }
});
assert.equal(result.results[0].successfulRuns, 3);
assert.equal(result.results[0].successRate, 1);
assert.equal(result.results[0].repeatableOutput, true);
assert.equal(result.results[0].qualityScore, null);
assert.equal(result.storesPromptOrOutput, false);

const partial = await runNOVAModelBenchmark({
  models: ['ollama:unstable'],
  runs: 2,
  runSample: async () => { throw new Error('offline'); }
});
assert.equal(partial.results[0].successfulRuns, 0);
assert.equal(partial.results[0].successRate, 0);
assert.equal(partial.results[0].repeatableOutput, false);

const wrongAnswer = await runNOVAModelBenchmark({
  models: ['ollama:wrong'],
  runs: 2,
  runSample: async () => 'I cannot follow that exact instruction.'
});
assert.equal(wrongAnswer.results[0].successfulRuns, 0);
assert.equal(wrongAnswer.results[0].successRate, 0);

await assert.rejects(() => runNOVAModelBenchmark({
  models: ['groq:paid'],
  runSample: async () => 'x'
}), /Only unique Ollama/);

await assert.rejects(() => runNOVAModelBenchmark({
  models: ['ollama:x'],
  runs: 6,
  runSample: async () => 'x'
}), /between 1 and 5/);

await assert.rejects(() => runNOVAModelBenchmark({
  models: ['ollama:x', 'ollama:x'],
  runSample: async () => 'x'
}), /Only unique Ollama/);

console.log('NOVA benchmark tests passed.');
