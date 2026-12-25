import assert from 'node:assert/strict';
import { createNOVAPCDiscoveryJobStore } from '../server/nova-pc-discovery-jobs.js';
import { createNOVAPCDiscoveryTransportHandlers } from '../server/nova-pc-discovery-transport-handlers.js';

const store = createNOVAPCDiscoveryJobStore();
const handlers = createNOVAPCDiscoveryTransportHandlers({ jobStore: store });
const phone = { kind: 'device', id: 'phone-transport-1' };
const pcA = { kind: 'pc-local-user', id: 'pc_transport_A' };
const pcB = { kind: 'pc-local-user', id: 'pc_transport_B' };
const jobA = store.create({ actor: phone, targetOrigin: 'https://a.example', purpose: 'Read public API A' });
const jobB = store.create({ actor: phone, targetOrigin: 'https://b.example', purpose: 'Read public API B' });
store.approve(jobA.id, pcA);
store.approve(jobB.id, pcB);

assert.deepEqual(handlers.claimJobs({ deviceId: pcA.id, limit: 5 }).map(job => job.id), [jobA.id]);
assert.deepEqual(handlers.claimJobs({ deviceId: pcB.id, limit: 5 }).map(job => job.id), [jobB.id]);
assert.throws(() => handlers.submitResult({
  deviceId: pcB.id, jobId: jobA.id,
  result: { origin: jobA.targetOrigin, definition: { endpoints: [] } }
}), { status: 403 });
const completed = handlers.submitResult({
  deviceId: pcA.id, jobId: jobA.id,
  result: { origin: jobA.targetOrigin, definition: { endpoints: [{ method: 'GET', path: '/v1' }] } }
});
assert.equal(completed.status, 'completed');
console.log('NOVA PC discovery transport binding tests passed.');
