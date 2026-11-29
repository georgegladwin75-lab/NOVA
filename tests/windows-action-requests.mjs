import assert from 'node:assert/strict';
import {
  registerWindowsActionRequest,
  consumeWindowsActionRequest,
  WINDOWS_ACTION_REQUEST_TTL_MS
} from '../server/windows-action-requests.js';

const now = 1_800_000_000_000;
const request = {
  id: 'request-one',
  ownerId: 'android-device-one',
  kind: 'windows_create_text_file',
  params: { path: 'Documents/nova.txt', content: 'hello' },
  now
};
registerWindowsActionRequest(request);
assert.throws(() => consumeWindowsActionRequest({ id: request.id, ownerId: 'other-device', now: now + 1 }),
  error => error.status === 403);
assert.deepEqual(consumeWindowsActionRequest({ id: request.id, ownerId: request.ownerId, now: now + 2 }), {
  kind: request.kind, params: request.params
});
assert.throws(() => consumeWindowsActionRequest({ id: request.id, ownerId: request.ownerId, now: now + 3 }),
  error => error.status === 404);

registerWindowsActionRequest({ ...request, id: 'request-expired' });
assert.throws(() => consumeWindowsActionRequest({
  id: 'request-expired', ownerId: request.ownerId, now: now + WINDOWS_ACTION_REQUEST_TTL_MS
}), error => error.status === 410);
assert.throws(() => registerWindowsActionRequest({ ...request, id: 'bad-kind', kind: 'shell_command' }));
assert.throws(() => registerWindowsActionRequest({ ...request, id: 'no-owner', ownerId: '' }));
console.log('Windows action approval request tests passed.');
