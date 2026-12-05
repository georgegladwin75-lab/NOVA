import assert from 'node:assert/strict';
import { appendNOVAAgentTaskProgress } from '../server/nova-task-progress.js';

const task = {
  id: 'progress-1',
  createdAt: 100,
  updatedAt: 200,
  progress: []
};

const time = appendNOVAAgentTaskProgress(task, {
  stage: 'reasoning',
  message: 'A'.repeat(300)
}, 150);
assert.equal(time, 200, 'progress timestamps must not move backwards');
assert.equal(task.updatedAt, 200);
assert.equal(task.progress[0].message.length, 160);

appendNOVAAgentTaskProgress(task, { stage: 'invalid stage!', message: 'next' }, 250);
assert.equal(task.progress.at(-1).stage, 'working');
assert.equal(task.updatedAt, 250);

for (let i = 0; i < 25; i++) {
  appendNOVAAgentTaskProgress(task, { stage: 'working', message: String(i) }, 300 + i);
}
assert.equal(task.progress.length, 20);
assert.equal(task.progress[0].message, '5');
assert.equal(task.progress.at(-1).message, '24');

assert.throws(() => appendNOVAAgentTaskProgress(null, {}, 1), /requires a task/);
assert.throws(() => appendNOVAAgentTaskProgress(task, {}, NaN), /time must be finite/);

console.log('NOVA bounded task progress tests passed.');
