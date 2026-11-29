import crypto from 'node:crypto';

const CHALLENGE_TTL_MS = 60_000;
const SESSION_TTL_MS = 5 * 60_000;
const CONFIRMATION = 'ACTIVATE GOD MODE';
const challenges = new Map();
const sessions = new Map();

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function matchesDigest(value, expectedDigest) {
  return typeof value === 'string' && crypto.timingSafeEqual(hash(value), expectedDigest);
}

function requireOwner(ownerId) {
  if (typeof ownerId !== 'string' || !ownerId.trim() || ownerId.length > 256) {
    throw fail('A verified paired Android device is required.', 403);
  }
}

export function createGodModeChallenge({ ownerId, now = Date.now() }) {
  requireOwner(ownerId);
  const challenge = crypto.randomBytes(32).toString('hex');
  challenges.set(ownerId, { digest: hash(challenge), expiresAt: now + CHALLENGE_TTL_MS });
  return { challenge, expiresAt: now + CHALLENGE_TTL_MS };
}

export function activateGodMode({ ownerId, challenge, confirmation, now = Date.now() }) {
  requireOwner(ownerId);
  const pending = challenges.get(ownerId);
  challenges.delete(ownerId); // one attempt only, including incorrect confirmation attempts
  if (!pending || pending.expiresAt <= now) throw fail('The activation challenge expired. Request a new one.', 410);
  if (typeof challenge !== 'string' || !matchesDigest(challenge, pending.digest)) {
    throw fail('The activation challenge is invalid.', 403);
  }
  if (confirmation !== CONFIRMATION) throw fail('Type the exact confirmation phrase to activate God Mode.', 400);

  const expiresAt = now + SESSION_TTL_MS;
  const sessionId = crypto.randomBytes(24).toString('hex');
  sessions.set(ownerId, { sessionId, expiresAt });
  return { active: true, expiresAt, sessionId };
}

export function deactivateGodMode(ownerId) {
  requireOwner(ownerId);
  challenges.delete(ownerId);
  const existed = sessions.delete(ownerId);
  return { active: false, deactivated: existed };
}

export function getGodModeStatus(ownerId, now = Date.now()) {
  requireOwner(ownerId);
  const session = sessions.get(ownerId);
  if (!session || session.expiresAt <= now) {
    sessions.delete(ownerId);
    return { active: false, expiresAt: null, remainingMs: 0 };
  }
  return { active: true, expiresAt: session.expiresAt, remainingMs: session.expiresAt - now };
}

export function isGodModeActive(ownerId, now = Date.now()) {
  return getGodModeStatus(ownerId, now).active;
}

export const GOD_MODE_SESSION_TTL_MS = SESSION_TTL_MS;
export const GOD_MODE_CHALLENGE_TTL_MS = CHALLENGE_TTL_MS;
