import assert from 'node:assert/strict';
import { createNOVAAgentTaskAdmission } from '../server/nova-agent-task-admission.js';
import { NOVAIdempotencyStore } from '../server/nova-idempotency.js';

function makeHarness({ maxTasks = 50, persistTasks = async () => {}, tasks = new Map(), idempotencyStore } = {}) {
  let sequence = 0;
  const store = idempotencyStore || new NOVAIdempotencyStore();
  const admit = createNOVAAgentTaskAdmission({
    tasks, idempotencyStore: store, persistTasks, maxTasks,
    createId: () => `task-${++sequence}`,
    now: () => 1234
  });
  const req = (key, auth = { kind: 'master', id: 'master' }) => ({
    auth,
    get(name) { return name === 'Idempotency-Key' ? key : undefined; }
  });
  return { admit, req, tasks, store };
}

{
  const h = makeHarness();
  const first = await h.admit({
    req: h.req('request-0001'),
    messages: [{ role: 'user', content: 'hello' }],
    safeMemories: []
  });
  assert.equal(first.task.status, 'queued');
  assert.equal(h.tasks.size, 1);

  const replay = await h.admit({
    req: h.req('request-0001'),
    messages: [{ role: 'user', content: 'hello' }],
    safeMemories: []
  });
  assert.equal(replay.replay, true);
  assert.equal(replay.task.id, first.task.id);
  assert.equal(h.tasks.size, 1, 'a retry must not create a second task');

  const conflict = await h.admit({
    req: h.req('request-0001'),
    messages: [{ role: 'user', content: 'different' }],
    safeMemories: []
  });
  assert.equal(conflict.statusCode, 409);
}

{
  const h = makeHarness();
  const invalid = await h.admit({ req: h.req('short'), messages: [], safeMemories: [] });
  assert.equal(invalid.statusCode, 400);
  assert.equal(h.tasks.size, 0);
}

{
  const h = makeHarness({ maxTasks: 1 });
  const first = await h.admit({ req: h.req('request-0001'), messages: [], safeMemories: [] });
  assert.ok(first.task);
  const blocked = await h.admit({ req: h.req('request-0002'), messages: [], safeMemories: [] });
  assert.equal(blocked.statusCode, 503);
  assert.equal(h.store.entries.size, 1, 'capacity rejection releases its newly reserved key');
}

{
  const h = makeHarness({
    persistTasks: async () => { throw new Error('private disk detail'); }
  });
  const failed = await h.admit({
    req: h.req('request-0001'), messages: [{ role: 'user', content: 'hello' }], safeMemories: []
  });
  assert.equal(failed.statusCode, 503);
  assert.deepEqual(failed.body, { error: 'NOVA could not safely save task state. Please try again.' });
  assert.equal(h.tasks.size, 0, 'failed persistence removes the in-memory task');
  assert.equal(h.store.entries.size, 0, 'failed persistence releases the idempotency reservation');
}

{
  const tasks = new Map();
  const store = new NOVAIdempotencyStore();
  const first = makeHarness({ tasks, idempotencyStore: store });
  await first.admit({ req: first.req('request-0001'), messages: [], safeMemories: [] });
  tasks.clear(); // Simulate a retained idempotency key whose in-memory task disappeared.
  const retry = await first.admit({ req: first.req('request-0001'), messages: [], safeMemories: [] });
  assert.ok(retry.task, 'an orphaned replay reservation is safely replaced with a fresh task');
  assert.equal(tasks.size, 1);
}

{
  const h = makeHarness();
  const master = await h.admit({
    req: h.req('request-0001', { kind: 'device', id: 'device-1' }),
    messages: [], safeMemories: []
  });
  assert.ok(master.task);
  const isolated = await h.admit({
    req: h.req('request-0001', { kind: 'device', id: 'device-2' }),
    messages: [], safeMemories: []
  });
  assert.ok(isolated.task, 'idempotency keys are scoped to authenticated identities');
}

assert.throws(() => createNOVAAgentTaskAdmission({}), /dependencies are required/);
console.log('NOVA agent task admission tests passed.');
