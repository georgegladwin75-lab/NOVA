import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createNOVAPersistentPCDiscoveryJobStore } from '../server/nova-pc-discovery-job-persistence.js';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-pc-jobs-'));
const storePath = path.join(directory, 'jobs.json');
let now = 1_800_000_000_000;
const options = { storePath, now: () => now, ttlMs: 60_000, maxJobs: 10 };
const phone = { kind: 'device', id: 'phone-persist-123' };
const pc = { kind: 'pc-local-user', id: 'pc_persist_123456' };

try {
  let store = await createNOVAPersistentPCDiscoveryJobStore(options);
  const created = await store.create({
    actor: phone, targetOrigin: 'https://example.com', purpose: 'Inspect public read-only API'
  });
  await store.approve(created.id, pc);

  // Recreate the store as if the server process restarted.
  store = await createNOVAPersistentPCDiscoveryJobStore(options);
  assert.equal((await store.get(created.id, phone)).status, 'approved');
  assert.equal((await store.get(created.id, phone)).assignedPcDeviceId, pc.id);
  assert.deepEqual((await store.listApprovedForPC(pc.id)).map(job => job.id), [created.id]);

  const completed = await store.complete(created.id, pc, {
    origin: 'https://example.com',
    definition: { endpoints: [{ method: 'GET', path: '/v1/items' }] }
  });
  assert.equal(completed.status, 'completed');

  store = await createNOVAPersistentPCDiscoveryJobStore(options);
  assert.equal((await store.get(created.id, phone)).status, 'completed');
  assert.equal((await store.get(created.id, phone)).result.definition.endpoints[0].path, '/v1/items');

  const pending = await store.create({
    actor: phone, targetOrigin: 'https://pending.example', purpose: 'Pending survives restart'
  });
  store = await createNOVAPersistentPCDiscoveryJobStore(options);
  assert.equal((await store.get(pending.id, phone)).status, 'pending_pc_approval');

  const corruptPath = path.join(directory, 'corrupt.json');
  await fs.writeFile(corruptPath, '{"version":1,"jobs":[{"bad":true}]}');
  await assert.rejects(
    () => createNOVAPersistentPCDiscoveryJobStore({ ...options, storePath: corruptPath }),
    /journal_schema_invalid/
  );
  console.log('NOVA durable PC discovery job tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
