import assert from 'node:assert/strict';
import { NOVA_CAPABILITY_EVALUATION_VERSION, evaluateNOVAModelCapabilities } from '../server/nova-capability-evaluation.js';

assert.equal(NOVA_CAPABILITY_EVALUATION_VERSION, '0.1.0');
const calls = [];
const probeErrors = [];
const fakeFetch = async (url, options) => {
  const body = JSON.parse(options.body);
  calls.push({ url: String(url), body, options });
  if (body.tools) {
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        choices: [{ message: {
          tool_calls: [{
            id: 'probe-1',
            type: 'function',
            function: { name: 'nova_capability_probe', arguments: '{"value":"NOVA_PROBE_OK"}' }
          }]
        } }]
      })
    };
  }
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: '{"status":"NOVA_PROBE_OK"}' } }]
    })
  };
};
const result = await evaluateNOVAModelCapabilities({
  config: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: 'demo', key: '' },
  fetchImpl: fakeFetch,
  onProbeError: diagnostic => probeErrors.push({ probe: diagnostic.probe, name: diagnostic.error?.name, message: diagnostic.error?.message })
});
assert.equal(result.probes.toolCalling.status, 'passed_once', JSON.stringify(probeErrors));
assert.equal(result.probes.structuredJson.status, 'passed_once');
assert.equal(result.probes.vision.status, 'not_tested');
assert.equal(result.probes.contextLength.status, 'not_tested');
assert.equal(calls.length, 2);
assert.equal(calls[0].body.tools[0].function.name, 'nova_capability_probe');
assert.equal(calls[1].body.response_format.type, 'json_object');
assert.equal(calls.every(call => call.options.headers.Authorization === undefined), true);

const failed = await evaluateNOVAModelCapabilities({
  config: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: 'demo' },
  fetchImpl: async () => { throw new Error('secret upstream detail'); }
});
assert.equal(failed.probes.toolCalling.status, 'probe_error');
assert.equal(failed.probes.structuredJson.status, 'probe_error');
assert.equal(JSON.stringify(failed).includes('secret upstream detail'), false);

await assert.rejects(
  () => evaluateNOVAModelCapabilities({ config: {} }),
  /configured model/
);
console.log('NOVA capability evaluation tests passed.');
