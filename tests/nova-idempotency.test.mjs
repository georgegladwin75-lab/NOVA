import assert from 'node:assert/strict';
import { fingerprintNOVARequest, NOVAIdempotencyStore } from '../server/nova-idempotency.js';

let now = 1000;
const store = new NOVAIdempotencyStore({ ttlMs: 100, maxEntries: 2, now: () => now });
const fingerprint = fingerprintNOVARequest({ messages: [{ role: 'user', content: 'hello' }] });
const first = store.reserve({ key: 'request-0001', scope: 'master:master', fingerprint, taskId: 'task-one' });
assert.deepEqual(first, { status: 'created', taskId: 'task-one' });
assert.deepEqual(store.reserve({ key: 'request-0001', scope: 'master:master', fingerprint, taskId: 'task-two' }),
  { status: 'replay', taskId: 'task-one' });
assert.equal(store.reserve({ key: 'request-0001', scope: 'master:master',
  fingerprint: fingerprintNOVARequest({ messages: [{ role: 'user', content: 'different' }] }), taskId: 'task-two' }).status, 'conflict');
assert.equal(store.reserve({ key: 'request-0001', scope: 'device:device-2', fingerprint, taskId: 'task-three' }).status, 'created',
  'keys are isolated between authenticated identities');
assert.equal(store.reserve({ key: 'short', scope: 'master:master', fingerprint, taskId: 'bad' }).status, 'invalid');
assert.equal(store.release({ key: 'request-0001', scope: 'master:master', fingerprint, taskId: 'wrong' }), false);
assert.equal(store.release({ key: 'request-0001', scope: 'master:master', fingerprint, taskId: 'task-one' }), true);
assert.equal(store.reserve({ key: 'request-0001', scope: 'master:master', fingerprint, taskId: 'task-four' }).status, 'created');
store.reserve({ key: 'request-0002', scope: 'master:master', fingerprint, taskId: 'task-five' });
store.reserve({ key: 'request-0003', scope: 'master:master', fingerprint, taskId: 'task-six' });
// Scope/key pairs must remain distinct even when their text contains colons.
const collisionStore = new NOVAIdempotencyStore({ maxEntries: 4, now: () => now });
assert.equal(collisionStore.reserve({ key: 'c1234567', scope: 'a:b', fingerprint, taskId: 'collision-one' }).status, 'created');
assert.equal(collisionStore.reserve({ key: 'b:c1234567', scope: 'a', fingerprint, taskId: 'collision-two' }).status, 'created');
assert.equal(collisionStore.entries.size, 2, 'distinct scope/key pairs cannot collide');

assert.equal(store.entries.size, 2, 'store remains bounded');

assert.throws(
  () => new NOVAIdempotencyStore({ now: 123 }),
  /invalid idempotency clock/,
  'the clock must be callable'
);
const invalidClock = new NOVAIdempotencyStore({ now: () => NaN });
assert.throws(
  () => invalidClock.reserve({ key: 'request-0001', scope: 'master:master', fingerprint, taskId: 'task-clock' }),
  /invalid idempotency clock value/,
  'an invalid clock must fail closed instead of retaining keys forever'
);
assert.equal(invalidClock.entries.size, 0);
assert.equal(store.reserve({ key: 'request-0004', scope: 'master:master', fingerprint, taskId: 'task-seven' }).status, 'capacity',
  'live idempotency keys are never evicted when capacity is reached');
now += 101;
assert.equal(store.reserve({ key: 'request-0001', scope: 'master:master', fingerprint, taskId: 'task-seven' }).status, 'created',
  'expired keys can be safely reused');
console.log('NOVA idempotency tests passed.');
