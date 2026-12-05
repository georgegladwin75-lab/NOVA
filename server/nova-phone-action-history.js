import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './paths.js';
import { readNOVAJsonFile, writeNOVAJsonFile, serializeNOVAFileWrite } from './nova-journal-store.js';

const HISTORY_PATH = path.resolve(DATA_DIR, 'nova-phone-action-history.json');
const MAX_EVENTS = 500;
const MAX_BYTES = 192 * 1024;
const MAX_ACTIVE = 100;
const SESSION_TTL_MS = 15 * 60 * 1000;
const sessions = new Map();

const STATUSES = ['approved', 'started', 'completed', 'failed', 'handoff_ready', 'interrupted'];
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'handoff_ready', 'interrupted']);
const KINDS = ['alarm', 'timer', 'calendar_event', 'open_app', 'call'];

function validEvent(event) {
  return event && typeof event.id === 'string' && event.id.length <= 120 &&
    KINDS.includes(event.kind) && STATUSES.includes(event.status) &&
    Number.isSafeInteger(event.at) && event.at >= 0;
}
function validStore(value) {
  return value?.version === 1 && Array.isArray(value.events) &&
    value.events.length <= MAX_EVENTS && value.events.every(validEvent);
}
function readStore() {
  return readNOVAJsonFile(HISTORY_PATH, {
    maxBytes: MAX_BYTES, validate: validStore, emptyValue: () => ({ version: 1, events: [] })
  });
}
async function appendEvent(event) {
  const store = await readStore();
  store.events.push({ id: event.id, kind: event.kind, status: event.status, at: event.at });
  store.events = store.events.slice(-MAX_EVENTS);
  await writeNOVAJsonFile(HISTORY_PATH, store, MAX_BYTES);
}

/** Metadata-only journal: never store action parameters, phone numbers, titles or descriptions. */
export function recordNOVAPhoneAction(event) {
  if (!validEvent(event)) throw new Error('Invalid NOVA phone-action history event');
  return serializeNOVAFileWrite(HISTORY_PATH, async () => {
    await appendEvent(event);
    return { recorded: true };
  });
}

/**
 * Reconcile non-terminal records after a process restart.
 * An approved/started action may or may not have reached the device; never retry it.
 * The latest record per ID is used, making repeated startup recovery idempotent.
 */
export function recoverInterruptedNOVAPhoneActions({ now = Date.now() } = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid recovery timestamp');
  return serializeNOVAFileWrite(HISTORY_PATH, async () => {
    const store = await readStore();
    const latest = new Map();
    for (const event of store.events) latest.set(event.id, event);
    const interrupted = [];
    for (const event of latest.values()) {
      if (event.status === 'approved' || event.status === 'started') {
        interrupted.push({ id: event.id, kind: event.kind, status: 'interrupted', at: Math.max(now, event.at) });
      }
    }
    if (interrupted.length) {
      store.events.push(...interrupted);
      store.events = store.events.slice(-MAX_EVENTS);
      await writeNOVAJsonFile(HISTORY_PATH, store, MAX_BYTES);
    }
    sessions.clear();
    return { recovered: interrupted.length };
  });
}

export async function listNOVAPhoneActionHistory({ limit = 100 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error('History limit must be between 1 and 200');
  const store = await readStore();
  return store.events.slice(-limit).reverse();
}

export async function createNOVAPhoneActionSession({ id, kind }) {
  if (typeof id !== 'string' || !id.trim() || id.length > 120 || !KINDS.includes(kind)) throw new Error('Invalid phone-action session');
  const now = Date.now();
  for (const [key, value] of sessions) if (value.expiresAt <= now) sessions.delete(key);
  if (sessions.size >= MAX_ACTIVE) throw new Error('Phone-action session capacity reached');
  const token = crypto.randomBytes(32).toString('base64url');
  await recordNOVAPhoneAction({ id, kind, status: 'approved', at: now });
  sessions.set(token, { id, kind, state: 'approved', expiresAt: now + SESSION_TTL_MS });
  return token;
}

export async function advanceNOVAPhoneActionSession({ token, status }) {
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return { ok: false, reason: 'session-invalid-or-expired' };
  }
  const allowed = { approved: ['started', 'failed'], started: ['completed', 'failed', 'handoff_ready'] };
  if (!allowed[session.state]?.includes(status)) return { ok: false, reason: 'invalid-transition' };
  await recordNOVAPhoneAction({ id: session.id, kind: session.kind, status, at: Date.now() });
  session.state = status;
  if (TERMINAL_STATUSES.has(status)) sessions.delete(token);
  return { ok: true };
}
