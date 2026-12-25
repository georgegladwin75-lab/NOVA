import crypto from 'node:crypto';

const DEFAULT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 10_000;
const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export function fingerprintNOVARequest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export class NOVAIdempotencyStore {
  constructor({ ttlMs = DEFAULT_TTL_MS, maxEntries = DEFAULT_MAX_ENTRIES, now = () => Date.now() } = {}) {
    if (!Number.isFinite(ttlMs) || ttlMs < 1) throw new Error('invalid idempotency TTL');
    if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new Error('invalid idempotency capacity');
    if (typeof now !== 'function') throw new Error('invalid idempotency clock');
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.now = now;
    this.entries = new Map();
  }

  reserve({ key, scope, fingerprint, taskId }) {
    if (typeof key !== 'string' || !KEY_PATTERN.test(key)) return { status: 'invalid' };
    if (typeof scope !== 'string' || !scope || scope.length > 160 ||
        typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint) ||
        typeof taskId !== 'string' || !taskId) return { status: 'invalid' };

    const now = this.now();
    if (!Number.isFinite(now)) throw new Error('invalid idempotency clock value');
    for (const [storedKey, entry] of this.entries) {
      if (now - entry.createdAt >= this.ttlMs) this.entries.delete(storedKey);
    }

    const mapKey = JSON.stringify([scope, key]);
    const existing = this.entries.get(mapKey);
    if (existing) {
      if (existing.fingerprint !== fingerprint) return { status: 'conflict' };
      return { status: 'replay', taskId: existing.taskId };
    }

    // Never evict an unexpired key: doing so could turn a legitimate
    // network retry into a duplicate task. Back-pressure is safer.
    if (this.entries.size >= this.maxEntries) return { status: 'capacity' };
    this.entries.set(mapKey, { fingerprint, taskId, createdAt: now });
    return { status: 'created', taskId };
  }

  release({ key, scope, fingerprint, taskId }) {
    if (typeof key !== 'string' || typeof scope !== 'string') return false;
    const mapKey = JSON.stringify([scope, key]);
    const entry = this.entries.get(mapKey);
    if (!entry || entry.fingerprint !== fingerprint || entry.taskId !== taskId) return false;
    return this.entries.delete(mapKey);
  }
}
