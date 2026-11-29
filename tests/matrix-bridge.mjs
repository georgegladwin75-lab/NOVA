import assert from 'node:assert/strict';
import { assertMatrixE2EESupported, parseCsvSet, parseMatrixCommand } from '../server/matrix-bridge.js';

const rooms = parseCsvSet('!room:example.org, !other:example.org,,');
const senders = parseCsvSet('@owner:example.org,@trusted:example.org');
assert.equal(rooms.size, 2);
assert.deepEqual(parseMatrixCommand({
  roomId: '!room:example.org',
  sender: '@owner:example.org',
  body: '!nova check NOVA status',
  botUserId: '@nova:example.org',
  allowedRooms: rooms,
  allowedSenders: senders
}), { accepted: true, command: 'check NOVA status' });

assert.equal(parseMatrixCommand({
  roomId: '!unknown:example.org', sender: '@owner:example.org',
  body: '!nova hello', botUserId: '@nova:example.org',
  allowedRooms: rooms, allowedSenders: senders
}).reason, 'room_not_allowed');
assert.equal(parseMatrixCommand({
  roomId: '!room:example.org', sender: '@stranger:example.org',
  body: '!nova hello', botUserId: '@nova:example.org',
  allowedRooms: rooms, allowedSenders: senders
}).reason, 'sender_not_allowed');
assert.equal(parseMatrixCommand({
  roomId: '!room:example.org', sender: '@nova:example.org',
  body: '!nova hello', botUserId: '@nova:example.org',
  allowedRooms: rooms, allowedSenders: senders
}).reason, 'sender_not_allowed');
assert.equal(parseMatrixCommand({
  roomId: '!room:example.org', sender: '@owner:example.org',
  body: 'hello', botUserId: '@nova:example.org',
  allowedRooms: rooms, allowedSenders: senders
}).reason, 'not_a_command');
assert.equal(parseMatrixCommand({
  roomId: '!room:example.org', sender: '@owner:example.org',
  body: '!novax run something', botUserId: '@nova:example.org',
  allowedRooms: rooms, allowedSenders: senders
}).reason, 'not_a_command', 'command prefix must end at a whitespace boundary');
assert.equal(parseMatrixCommand({
  roomId: '!room:example.org', sender: '@owner:example.org',
  body: '!nova ' + 'x'.repeat(2100), botUserId: '@nova:example.org',
  allowedRooms: rooms, allowedSenders: senders
}).reason, 'invalid_message');
assert.doesNotThrow(() => assertMatrixE2EESupported({ MATRIX_E2EE_ENABLED: 'false' }));
assert.throws(
  () => assertMatrixE2EESupported({ MATRIX_E2EE_ENABLED: 'true' }),
  /does not support bot cross-signing and device verification/,
  'E2EE must fail closed until cross-signing is implemented'
);

console.log('All Matrix bridge policy tests passed.');
