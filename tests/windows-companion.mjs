import assert from 'node:assert/strict';
import {
  requestWindowsTask,
  takeWindowsTask,
  completeWindowsTask,
  isWindowsDeviceOnline,
  _resetWindowsTasksForTests
} from '../server/windows-companion.js';

_resetWindowsTasksForTests();
const pending = requestWindowsTask('win-1', 'system_status', {}, { timeoutMs: 3000 });
assert.equal(isWindowsDeviceOnline('win-1'), false);
const task = takeWindowsTask('win-1');
assert.ok(task?.id);
assert.equal(task.action, 'system_status');
assert.deepEqual(task.args, {});
assert.equal(isWindowsDeviceOnline('win-1'), true);
assert.equal(takeWindowsTask('win-2'), null);
assert.equal(completeWindowsTask('win-2', task.id, { ok: true }), false);
assert.equal(completeWindowsTask('win-1', task.id, { ok: true }), true);
assert.deepEqual(await pending, { ok: true });
assert.deepEqual(await requestWindowsTask('win-1', 'shell_command', { command: 'whoami' }),
  { error: 'This Windows action is not allowed.' });
assert.deepEqual(await requestWindowsTask('win-1', 'read_file', {}),
  { error: 'A valid Windows path is required.' });
_resetWindowsTasksForTests();
console.log('All Windows Companion queue tests passed.');
