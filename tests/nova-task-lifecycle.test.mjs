import assert from 'node:assert/strict';
import { cancelNOVAAgentTask } from '../server/nova-task-lifecycle.js';

function task(status = 'running') {
  return {
    id: 'task-123',
    status,
    createdAt: 1,
    updatedAt: 9999999999999,
    progress: [],
    controller: new AbortController()
  };
}

const active = task();
const cancelled = cancelNOVAAgentTask(active, { kind: 'master' });
assert.equal(cancelled.statusCode, 200);
assert.deepEqual(cancelled.body, { taskId: 'task-123', status: 'cancelling' });
assert.equal(active.controller.signal.aborted, true);
assert.equal(active.status, 'cancelling');
assert.equal(active.progress.at(-1).stage, 'cancelling');
assert.equal(active.progress.at(-1).time, active.updatedAt);
assert.equal(active.updatedAt, 9999999999999,
  'cancellation must not move the task clock backwards');

const repeated = cancelNOVAAgentTask(active, { kind: 'master' });
assert.equal(repeated.statusCode, 409);

const paired = task();
const denied = cancelNOVAAgentTask(paired, { kind: 'paired' });
assert.equal(denied.statusCode, 403);
assert.equal(paired.controller.signal.aborted, false);
assert.equal(paired.status, 'running');

const missing = cancelNOVAAgentTask(null, { kind: 'master' });
assert.equal(missing.statusCode, 404);

for (const status of ['completed', 'failed', 'cancelled', 'interrupted', 'expired']) {
  const finished = task(status);
  const result = cancelNOVAAgentTask(finished, { kind: 'master' });
  assert.equal(result.statusCode, 409);
  assert.equal(finished.controller.signal.aborted, false);
}

const noController = { id: 'legacy', status: 'running', progress: [] };
assert.equal(cancelNOVAAgentTask(noController, { kind: 'master' }).statusCode, 409);

console.log('NOVA task lifecycle tests passed.');
