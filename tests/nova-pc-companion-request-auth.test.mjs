import assert from 'node:assert/strict';
import {
  createNOVAPCCompanionRequestVerifier,
  signNOVAPCCompanionRequest
} from '../server/nova-pc-companion-request-auth.js';

let time = 1_800_000_000_000;
const token = 'pc_' + 'a'.repeat(48);
const credentialHash = await import('node:crypto').then(({ default: crypto }) =>
  crypto.createHash('sha256').update(token).digest('hex')
);
let revoked = false;
const verifier = createNOVAPCCompanionRequestVerifier({
  now: () => time,
  lookupCredential: async hash => hash === credentialHash
    ? { id: 'credential-1', deviceId: 'pc_device_123456', revoked }
    : null
});

const request = {
  token,
  timestamp: time,
  nonce: 'nonce_1234567890',
  method: 'POST',
  path: '/api/pc/companion/poll',
  body: JSON.stringify({ limit: 5 })
};
const signature = signNOVAPCCompanionRequest(request);
const accepted = await verifier.verify({ ...request, signature });
assert.deepEqual(accepted, {
  ok: true, deviceId: 'pc_device_123456', credentialId: 'credential-1'
});
assert.deepEqual(await verifier.verify({ ...request, signature }), {
  ok: false, status: 409, reason: 'replayed_nonce'
});

const badNonce = { ...request, nonce: 'nonce_abcdefghijkl' };
assert.equal((await verifier.verify({
  ...badNonce, signature: '0'.repeat(64)
})).reason, 'invalid_signature');
assert.equal((await verifier.verify({
  ...badNonce, timestamp: time - 61_000,
  signature: signNOVAPCCompanionRequest({ ...badNonce, timestamp: time - 61_000 })
})).reason, 'timestamp_out_of_window');
assert.equal((await verifier.verify({
  ...badNonce, path: '/api/agent/tasks',
  signature: signNOVAPCCompanionRequest({ ...badNonce, path: '/api/agent/tasks' })
})).reason, 'invalid_request_shape');
assert.equal((await verifier.verify({
  ...badNonce, body: 'x'.repeat(256 * 1024 + 1),
  signature: signNOVAPCCompanionRequest({ ...badNonce, body: 'x'.repeat(256 * 1024 + 1) })
})).reason, 'invalid_request_shape');

revoked = true;
const revokedRequest = { ...request, nonce: 'nonce_revoked_12345' };
assert.equal((await verifier.verify({
  ...revokedRequest, signature: signNOVAPCCompanionRequest(revokedRequest)
})).reason, 'credential_revoked_or_unknown');

time += 120_001;
assert.equal(verifier.pendingNonceCount(), 0);
console.log('NOVA PC Companion signed-request tests passed.');
