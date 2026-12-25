import assert from 'node:assert/strict';
import { createNOVAPCCompanionPairingStore } from '../server/nova-pc-companion-pairing.js';

let time = 1_800_000_000_000;
let codeCounter = 0;
let tokenCounter = 0;
const store = createNOVAPCCompanionPairingStore({
  now: () => time,
  requestTtlMs: 5000,
  grantTtlMs: 2000,
  maxPending: 2,
  randomCode: () => (++codeCounter === 1 ? 'ABC234' : 'DEF567'),
  randomToken: () => 'g'.repeat(40) + (++tokenCounter)
});
const localUser = { kind: 'pc-local-user' };
const companion = { kind: 'pc-companion' };

const request = store.createRequest({ deviceId: 'phone_12345678', deviceName: 'NOVA phone' });
assert.equal(request.userCode, 'ABC234');
assert.equal(store.pendingCount(), 1);
assert.throws(() => store.approveRequest(request.requestId, request.userCode, { kind: 'device' }), { status: 403 });
assert.throws(() => store.approveRequest(request.requestId, 'WRONG2', localUser), { status: 403 });

const approved = store.approveRequest(request.requestId, request.userCode, localUser);
assert.equal(approved.deviceId, 'phone_12345678');
assert.equal(store.pendingCount(), 0);
assert.throws(() => store.approveRequest(request.requestId, request.userCode, localUser), { status: 404 });
assert.throws(() => store.consumeGrant(approved.grant, approved.deviceId, { kind: 'device' }), { status: 403 });
assert.throws(() => store.consumeGrant(approved.grant, 'other_device_123', companion), { status: 401 });
const consumed = store.consumeGrant(approved.grant, approved.deviceId, companion);
assert.equal(consumed.deviceName, 'NOVA phone');
assert.throws(() => store.consumeGrant(approved.grant, approved.deviceId, companion), { status: 401 }, 'grant is single-use');

const expiring = store.createRequest({ deviceId: 'phone_abcdefgh', deviceName: 'Second phone' });
time += 6000;
assert.throws(() => store.approveRequest(expiring.requestId, expiring.userCode, localUser), { status: 404 });

const pending = store.createRequest({ deviceId: 'phone_87654321', deviceName: 'Third phone' });
assert.equal(store.revokePendingRequest(pending.requestId, localUser), true);
assert.equal(store.pendingCount(), 0);
assert.throws(() => store.createRequest({ deviceId: 'bad', deviceName: 'x' }), { status: 400 });
console.log('NOVA PC Companion pairing contract tests passed.');

const attemptsStore = createNOVAPCCompanionPairingStore({
  now: () => time, maxCodeAttempts: 2,
  randomCode: () => 'GHJ456',
  randomToken: () => 'z'.repeat(40)
});
const protectedRequest = attemptsStore.createRequest({ deviceId: 'phone_attempt_123', deviceName: 'Attempt test' });
assert.throws(() => attemptsStore.approveRequest(protectedRequest.requestId, 'WRONG2', localUser), { status: 403 });
assert.throws(() => attemptsStore.approveRequest(protectedRequest.requestId, 'WRONG3', localUser), { status: 403 });
assert.throws(() => attemptsStore.approveRequest(protectedRequest.requestId, protectedRequest.userCode, localUser), { status: 404 }, 'request is removed after the failed-attempt limit');
