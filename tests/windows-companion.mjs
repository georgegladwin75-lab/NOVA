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
const createPending = requestWindowsTask('win-1', 'create_text_file', {
  path: 'C:\\Users\\test\\Documents\\note.txt',
  content: 'Approved text'
}, { timeoutMs: 3000 });
const createTask = takeWindowsTask('win-1');
assert.equal(createTask.action, 'create_text_file');
assert.equal(createTask.args.content, 'Approved text');
assert.equal(completeWindowsTask('win-1', createTask.id, { created: true }), true);
assert.deepEqual(await createPending, { created: true });

const openPending = requestWindowsTask('win-1', 'open_app', { app: 'notepad' }, { timeoutMs: 3000 });
const openTask = takeWindowsTask('win-1');
assert.equal(openTask.action, 'open_app');
assert.deepEqual(openTask.args, { app: 'notepad' });
assert.equal(completeWindowsTask('win-1', openTask.id, { opened: true }), true);
assert.deepEqual(await openPending, { opened: true });

assert.deepEqual(await requestWindowsTask('win-1', 'open_app', { app: 'powershell' }),
  { error: 'Choose an allowlisted Windows app: notepad, calculator, explorer or settings.' });
assert.deepEqual(await requestWindowsTask('win-1', 'create_text_file', {
  path: 'C:\\Users\\test\\Documents\\note.exe', content: 'no'
}), { error: 'Windows Companion can create only .txt, .md, .csv, .json or .xml files.' });
_resetWindowsTasksForTests();
console.log('All Windows Companion queue tests passed.');
