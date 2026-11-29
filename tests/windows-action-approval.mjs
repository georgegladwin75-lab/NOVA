import assert from 'node:assert/strict';
import { normalizeApprovedWindowsAction } from '../server/windows-action-approval.js';

assert.deepEqual(normalizeApprovedWindowsAction('windows_create_text_file', {
  path: 'C:\\Users\\owner\\Documents\\note.txt', content: 'hello'
}), { action: 'create_text_file', args: { path: 'C:\\Users\\owner\\Documents\\note.txt', content: 'hello' } });
assert.deepEqual(normalizeApprovedWindowsAction('windows_open_app', { app: 'NOTEPAD' }), { action: 'open_app', args: { app: 'notepad' } });
assert.throws(() => normalizeApprovedWindowsAction('windows_create_text_file', { path: 'C:\\x\\app.exe', content: 'x' }));
assert.throws(() => normalizeApprovedWindowsAction('windows_open_app', { app: 'powershell' }));
assert.throws(() => normalizeApprovedWindowsAction('windows_create_text_file', { path: 'C:\\x\\a.txt', content: 'x'.repeat(20001) }));
assert.throws(() => normalizeApprovedWindowsAction('delete_file', { path: 'C:\\x\\a.txt' }));
console.log('All Windows action approval validation tests passed.');
