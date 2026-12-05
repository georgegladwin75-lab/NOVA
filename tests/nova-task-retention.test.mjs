import assert from 'node:assert/strict';
import { shouldExpireNOVAAgentTask } from '../server/nova-task-lifecycle.js';

const now = 1_800_000_000_000;
const ttl = 30 * 60 * 1000;

for (const status of ['queued', 'running', 'cancelling']) {
  assert.equal(shouldExpireNOVAAgentTask({ status, updatedAt: now - ttl - 1 }, now, ttl), false,
    `${status} tasks must remain addressable even when a tool has not reported progress`);
}

for (const status of ['completed', 'failed', 'cancelled', 'interrupted', 'expired']) {
  assert.equal(shouldExpireNOVAAgentTask({ status, updatedAt: now - ttl - 1 }, now, ttl), true,
    `${status} tasks should expire after the retention window`);
  assert.equal(shouldExpireNOVAAgentTask({ status, updatedAt: now - ttl }, now, ttl), false);
}

assert.equal(shouldExpireNOVAAgentTask({ status: 'completed', updatedAt: Number.NaN }, now, ttl), false);
assert.equal(shouldExpireNOVAAgentTask({ status: 'completed', updatedAt: now - ttl - 1 }, now, -1), false);
assert.equal(shouldExpireNOVAAgentTask(null, now, ttl), false);

console.log('NOVA task retention tests passed.');
