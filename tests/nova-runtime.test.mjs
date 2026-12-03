import assert from 'node:assert/strict';
import { NOVA_RUNTIME_VERSION, probeNOVAOllamaRuntime } from '../server/nova-runtime.js';

assert.equal(NOVA_RUNTIME_VERSION, '0.1.0');

const calls = [];
const nativeFetch = async (url, options) => {
  calls.push({ url: String(url), options });
  return {
    ok: true,
    status: 200,
    json: async () => ({ models: [
      { name: 'qwen2.5:7b-instruct', details: { family: 'qwen2' } },
      { name: 'llama3.2:3b' }
    ] })
  };
};
const found = await probeNOVAOllamaRuntime({
  chatCompletionsUrl: 'http://127.0.0.1:11434/v1/chat/completions',
  configuredModel: 'qwen2.5:7b-instruct',
  fetchImpl: nativeFetch
});
assert.equal(found.reachable, true);
assert.equal(found.modelsKnown, true);
assert.equal(found.modelAvailable, true);
assert.deepEqual(found.availableModels, ['qwen2.5:7b-instruct', 'llama3.2:3b']);
assert.equal(found.capabilities.toolCalling, 'unknown');
assert.equal(calls[0].url, 'http://127.0.0.1:11434/api/tags');

let fallbackCalls = 0;
const fallbackFetch = async url => {
  fallbackCalls++;
  if (String(url).endsWith('/api/tags')) return { ok: false, status: 404 };
  return { ok: true, status: 200, json: async () => ({ data: [{ id: 'model-a' }] }) };
};
const fallback = await probeNOVAOllamaRuntime({
  configuredModel: 'missing-model',
  fetchImpl: fallbackFetch
});
assert.equal(fallbackCalls, 2);
assert.equal(fallback.modelAvailable, false);

const wrongTag = await probeNOVAOllamaRuntime({
  configuredModel: 'qwen2.5:14b-instruct',
  fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ models: [{ name: 'qwen2.5:7b-instruct' }] }) })
});
assert.equal(wrongTag.modelAvailable, false, 'a different model tag must not count as installed');

const unknown = await probeNOVAOllamaRuntime({
  configuredModel: 'model-a',
  fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ unexpected: [] }) })
});
assert.equal(unknown.reachable, true);
assert.equal(unknown.modelsKnown, false);
assert.equal(unknown.modelAvailable, null);

const unsupportedLists = await probeNOVAOllamaRuntime({
  fetchImpl: async () => ({ ok: false, status: 404 })
});
assert.equal(unsupportedLists.reachable, true, 'an HTTP response proves the server is reachable');
assert.equal(unsupportedLists.modelsKnown, false);
assert.equal(unsupportedLists.modelAvailable, null);

const offline = await probeNOVAOllamaRuntime({
  fetchImpl: async () => { throw new Error('private upstream detail'); }
});
assert.equal(offline.reachable, false);
assert.equal(offline.error.includes('private upstream detail'), false);

await assert.rejects(
  () => probeNOVAOllamaRuntime({ chatCompletionsUrl: 'file:///etc/passwd', fetchImpl: nativeFetch }),
  /Invalid local model endpoint/
);

console.log('NOVA runtime discovery tests passed.');
