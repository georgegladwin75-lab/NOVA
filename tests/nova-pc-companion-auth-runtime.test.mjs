import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createNOVAPCCompanionAuthRuntime } from '../server/nova-pc-companion-auth-runtime.js';
import { signNOVAPCCompanionRequest } from '../server/nova-pc-companion-request-auth.js';

const token = 'npc_' + 'r'.repeat(48);
const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
let revoked = false;
const registry = {
  async lookupByHash(hash) {
    return hash === tokenHash
      ? { id: 'credential-runtime-1', deviceId: 'pc_runtime_123456', revoked }
      : null;
  }
};
let now = 1_800_000_000_000;
const runtime = createNOVAPCCompanionAuthRuntime({ credentialRegistry: registry, now: () => now });
const request = {
  token,
  timestamp: now,
  nonce: 'runtime_nonce_123456',
  method: 'POST',
  path: '/api/pc/companion/poll',
  body: '{"limit":3}'
};
const signature = signNOVAPCCompanionRequest(request);
assert.deepEqual(await runtime.verify({ ...request, signature }), {
  ok: true, deviceId: 'pc_runtime_123456', credentialId: 'credential-runtime-1'
});
assert.equal((await runtime.verify({
  ...request, nonce: 'runtime_nonce_abcdefghijkl',
  signature: signNOVAPCCompanionRequest({ ...request, nonce: 'runtime_nonce_abcdefghijkl' })
})).ok, true);
revoked = true;
assert.equal((await runtime.verify({
  ...request, nonce: 'runtime_nonce_revoked_1',
  signature: signNOVAPCCompanionRequest({ ...request, nonce: 'runtime_nonce_revoked_1' })
})).reason, 'credential_revoked_or_unknown');
assert.throws(() => createNOVAPCCompanionAuthRuntime({ credentialRegistry: {} }), /durable PC Companion credential registry/);
console.log('NOVA PC Companion auth runtime tests passed.');
