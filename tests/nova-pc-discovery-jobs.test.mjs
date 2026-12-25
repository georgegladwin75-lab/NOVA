import assert from 'node:assert/strict';
import { createNOVAPCDiscoveryJobStore } from '../server/nova-pc-discovery-jobs.js';

let time = 1_800_000_000_000;
const store = createNOVAPCDiscoveryJobStore({ now: () => time, ttlMs: 5000, maxJobs: 2 });
const phone = { kind: 'device', id: 'phone-1' };
const otherPhone = { kind: 'device', id: 'phone-2' };
const master = { kind: 'master', id: 'master' };
const localPC = { kind: 'pc-local-user', id: 'pc-local' };

const job = store.create({ actor: phone, targetOrigin: 'https://example.com', purpose: 'Discover public product API' });
assert.equal(job.status, 'pending_pc_approval');
assert.equal(job.scope, 'read-only');
assert.equal(job.targetOrigin, 'https://example.com');
assert.throws(() => store.get(job.id, otherPhone), { status: 403 });
assert.throws(() => store.approve(job.id, phone), { status: 403 }, 'remote phone must not approve PC capture');
assert.throws(() => store.complete(job.id, localPC, { origin: job.targetOrigin, definition: { endpoint: '/v1/items' } }), { status: 409 });
assert.throws(() => store.create({ actor: phone, targetOrigin: 'http://example.com', purpose: 'x' }), { status: 400 });
assert.throws(() => store.create({ actor: phone, targetOrigin: 'https://user:pass@example.com', purpose: 'x' }), { status: 400 });
assert.throws(() => store.create({ actor: phone, targetOrigin: 'https://example.com/private', purpose: 'x' }), { status: 400 });
assert.throws(() => store.create({ actor: phone, targetOrigin: 'https://127.0.0.1', purpose: 'x' }), { status: 400 });
assert.throws(() => store.create({ actor: phone, targetOrigin: 'https://example.com', purpose: 'x', scope: 'write' }), { status: 400 });

assert.equal(store.approve(job.id, localPC).status, 'approved');
assert.equal(store.get(job.id, master).assignedPcDeviceId, 'pc-local');
assert.equal(store.listApprovedForPC('pc-local').length, 1);
assert.equal(store.listApprovedForPC('pc-other').length, 0, 'another paired PC cannot claim this job');
assert.throws(() => store.complete(job.id, { kind: 'pc-local-user', id: 'pc-other' }, { origin: job.targetOrigin, definition: {} }), { status: 403 }, 'a different PC cannot submit a result');
assert.throws(() => store.complete(job.id, phone, { origin: job.targetOrigin, definition: {} }), { status: 403 });
assert.throws(() => store.complete(job.id, localPC, { origin: job.targetOrigin, definition: { headers: { Authorization: 'Bearer secret' } } }), { status: 400 });
assert.throws(() => store.complete(job.id, localPC, { origin: 'https://other.example', definition: { endpoint: '/v1' } }), { status: 400 });
const completed = store.complete(job.id, localPC, {
  origin: job.targetOrigin,
  definition: { name: 'Example public API', endpoints: [{ path: '/v1/items', method: 'GET' }] }
});
assert.equal(completed.status, 'completed');
assert.deepEqual(completed.result.definition.endpoints[0], { path: '/v1/items', method: 'GET' });

const cancelled = store.create({ actor: phone, targetOrigin: 'https://docs.example', purpose: 'Inspect docs API' });
assert.equal(store.cancel(cancelled.id, phone).status, 'cancelled');
assert.throws(() => store.create({ actor: phone, targetOrigin: 'https://one.example', purpose: '1' }), { status: 429 }, 'bounded store rejects capacity overflow');
time += 6000;
assert.equal(store.get(job.id, master).status, 'completed', 'completed jobs remain completed after their active deadline');
assert.equal(store.list(phone).length, 2);

const expiryStore = createNOVAPCDiscoveryJobStore({ now: () => time, ttlMs: 5000 });
const expiring = expiryStore.create({ actor: phone, targetOrigin: 'https://expire.example', purpose: 'Expiry check' });
time += 6000;
assert.equal(expiryStore.get(expiring.id, master).status, 'expired', 'pending jobs expire after their deadline');

console.log('NOVA PC discovery job contract tests passed.');
