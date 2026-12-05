import assert from 'node:assert/strict';
import { createNOVAAgentTaskScheduler } from '../server/nova-task-scheduler.js';

const waitFor = async predicate => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error('Timed out waiting for scheduler');
};

const errors = [];
const scheduler = createNOVAAgentTaskScheduler({
  maxConcurrent: 2,
  maxQueued: 3,
  onError: (error, task) => errors.push({ message: error.message, taskId: task?.id })
});
let active = 0;
let peak = 0;
const started = [];
const completed = [];
const releases = new Map();

function add(id) {
  return scheduler.enqueue({ id }, async () => {
    started.push(id);
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => releases.set(id, resolve));
    active -= 1;
    completed.push(id);
  });
}

assert.equal(add('a'), true);
assert.equal(add('b'), true);
assert.equal(add('c'), true);
assert.equal(add('d'), true);
assert.equal(add('e'), true);
assert.equal(add('f'), false, 'queue capacity must be bounded');
await waitFor(() => started.length === 2);
assert.equal(peak, 2);
assert.equal(add('a'), false, 'an active task ID cannot be scheduled twice');
assert.deepEqual(scheduler.getSnapshot(), {
  active: 2, queued: 3, maxConcurrent: 2, maxQueued: 3
});

releases.get('a')();
await waitFor(() => started.length === 3);
assert.deepEqual(started, ['a', 'b', 'c']);
releases.get('b')();
await waitFor(() => started.length === 4);
assert.deepEqual(started, ['a', 'b', 'c', 'd']);
releases.get('c')();
await waitFor(() => started.length === 5);
assert.deepEqual(started, ['a', 'b', 'c', 'd', 'e']);
releases.get('d')();
releases.get('e')();
await waitFor(() => completed.length === 5);
assert.equal(peak, 2);
assert.equal(errors.length, 0);

const cancellation = createNOVAAgentTaskScheduler({ maxConcurrent: 1, maxQueued: 2 });
let releaseBlocker;
let cancelledTaskRan = false;
assert.equal(cancellation.enqueue({ id: 'blocker' }, () =>
  new Promise(resolve => { releaseBlocker = resolve; })), true);
await waitFor(() => cancellation.getSnapshot().active === 1);
assert.equal(cancellation.enqueue({ id: 'cancel-before-start' }, async () => {
  cancelledTaskRan = true;
}), true);
assert.equal(cancellation.cancel('cancel-before-start'), true);
assert.equal(cancellation.cancel('cancel-before-start'), false);
assert.deepEqual(cancellation.getSnapshot(), {
  active: 1, queued: 0, maxConcurrent: 1, maxQueued: 2
});
releaseBlocker();
await waitFor(() => cancellation.getSnapshot().active === 0);
assert.equal(cancelledTaskRan, false, 'cancelled queued work must never execute');

const recovery = createNOVAAgentTaskScheduler({
  maxConcurrent: 1,
  onError: (error, task) => errors.push({ message: error.message, taskId: task?.id })
});
let recovered = false;
assert.equal(recovery.enqueue({ id: 'bad' }, async () => { throw new Error('expected failure'); }), true);
assert.equal(recovery.enqueue({ id: 'good' }, async () => { recovered = true; }), true);
await waitFor(() => recovered);
assert.deepEqual(errors, [{ message: 'expected failure', taskId: 'bad' }]);
assert.equal(recovery.getSnapshot().active, 0);

console.log('NOVA task scheduler tests passed.');

const observerFailure = createNOVAAgentTaskScheduler({
  maxConcurrent: 1,
  onError: () => { throw new Error('observer failure'); }
});
let ranAfterObserverFailure = false;
assert.equal(observerFailure.enqueue({ id: 'observer-bad' }, async () => {
  throw new Error('task failure');
}), true);
assert.equal(observerFailure.enqueue({ id: 'after-observer-bad' }, async () => {
  ranAfterObserverFailure = true;
}), true);
await waitFor(() => ranAfterObserverFailure);
assert.deepEqual(observerFailure.getSnapshot(), {
  active: 0, queued: 0, maxConcurrent: 1, maxQueued: 48
});

