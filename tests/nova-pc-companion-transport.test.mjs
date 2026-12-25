import assert from 'node:assert/strict';
import { createNOVAPCCompanionTransport } from '../server/nova-pc-companion-transport.js';

let deviceId = 'pc_transport_123456';
let verified = true;
const calls = [];
const transport = createNOVAPCCompanionTransport({
  authRuntime: {
    async verify(request) {
      calls.push(['verify', request]);
      return verified
        ? { ok: true, deviceId, credentialId: 'credential-transport-1' }
        : { ok: false, status: 401, reason: 'invalid_signature' };
    }
  },
  async claimJobs(input) {
    calls.push(['claim', input]);
    return [{ id: 'job-12345678', status: 'approved' }];
  },
  async submitResult(input) {
    calls.push(['complete', input]);
    return { accepted: true };
  },
  maxBatch: 5
});
const signedRequest = { signature: 'opaque-test-signature' };
const polled = await transport.poll({ signedRequest, body: { limit: 2 } });
assert.equal(polled.status, 200);
assert.deepEqual(calls.at(-1), ['claim', { deviceId, limit: 2 }]);
assert.equal((await transport.poll({ signedRequest, body: { limit: 6 } })).status, 400);
assert.equal((await transport.poll({ signedRequest, body: { origin: 'https://example.com' } })).status, 400);
assert.equal((await transport.complete({
  signedRequest, jobId: 'job-12345678', result: { safe: true }
})).status, 200);
assert.deepEqual(calls.at(-1)[1], {
  deviceId, credentialId: 'credential-transport-1',
  jobId: 'job-12345678', result: { safe: true }
});
verified = false;
assert.deepEqual(await transport.poll({ signedRequest, body: {} }), {
  status: 401, body: { error: 'invalid_signature' }
});
assert.equal(calls.filter(call => call[0] === 'claim').length, 1, 'unauthenticated requests never reach the job provider');
assert.throws(() => createNOVAPCCompanionTransport({ authRuntime: {}, claimJobs() {}, submitResult() {} }), /Invalid PC Companion transport/);
console.log('NOVA PC Companion transport tests passed.');
