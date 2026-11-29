import assert from 'node:assert/strict';
import {
  createGodModeChallenge,
  activateGodMode,
  deactivateGodMode,
  getGodModeStatus,
  isGodModeActive,
  GOD_MODE_SESSION_TTL_MS,
  GOD_MODE_CHALLENGE_TTL_MS
} from '../server/jarvis/god-mode.js';

const owner = 'paired-android-device';
const now = 1_800_000_000_000;
const challenge = createGodModeChallenge({ ownerId: owner, now });
assert.equal(challenge.expiresAt, now + GOD_MODE_CHALLENGE_TTL_MS);
assert.equal(getGodModeStatus(owner, now).active, false);
assert.throws(() => activateGodMode({ ownerId: owner, challenge: challenge.challenge, confirmation: 'yes', now }), error => error.status === 400);
assert.throws(() => activateGodMode({ ownerId: owner, challenge: challenge.challenge, confirmation: 'ACTIVATE GOD MODE', now }), error => error.status === 410, 'challenge is one-use even after wrong confirmation');

const next = createGodModeChallenge({ ownerId: owner, now });
assert.throws(() => activateGodMode({ ownerId: 'another-paired-device', challenge: next.challenge, confirmation: 'ACTIVATE GOD MODE', now }), error => error.status === 410, 'a different device cannot consume this device challenge');
const activated = activateGodMode({ ownerId: owner, challenge: next.challenge, confirmation: 'ACTIVATE GOD MODE', now });
assert.equal(activated.active, true);
assert.equal(activated.expiresAt, now + GOD_MODE_SESSION_TTL_MS);
assert.equal(isGodModeActive(owner, now + 1), true);
assert.equal(isGodModeActive('another-paired-device', now + 1), false, 'sessions are bound to one paired device');
assert.equal(getGodModeStatus(owner, now + GOD_MODE_SESSION_TTL_MS).active, false, 'session expires automatically');

const third = createGodModeChallenge({ ownerId: owner, now });
assert.throws(() => activateGodMode({ ownerId: 'different-device', challenge: third.challenge, confirmation: 'ACTIVATE GOD MODE', now }), error => error.status === 410);
const fourth = createGodModeChallenge({ ownerId: owner, now });
assert.throws(() => activateGodMode({ ownerId: owner, challenge: fourth.challenge, confirmation: 'ACTIVATE GOD MODE', now: now + GOD_MODE_CHALLENGE_TTL_MS }), error => error.status === 410);
const fifth = createGodModeChallenge({ ownerId: owner, now });
activateGodMode({ ownerId: owner, challenge: fifth.challenge, confirmation: 'ACTIVATE GOD MODE', now });
assert.deepEqual(deactivateGodMode(owner), { active: false, deactivated: true });
assert.equal(isGodModeActive(owner, now), false);
assert.throws(() => getGodModeStatus('', now), error => error.status === 403);
console.log('God Mode activation lifecycle tests passed.');
