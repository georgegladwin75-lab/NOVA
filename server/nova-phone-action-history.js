import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './paths.js';

const HISTORY_PATH = path.resolve(DATA_DIR, 'nova-phone-action-history.json');
const MAX_EVENTS = 500;
const MAX_BYTES = 192 * 1024;
const MAX_ACTIVE = 100;
const SESSION_TTL_MS = 15 * 60 * 1000;
let queue = Promise.resolve();
const sessions = new Map();

const STATUSES = ['approved', 'started', 'completed', 'failed', 'handoff_ready', 'interrupted'];
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'handoff_ready', 'interrupted']);
const KINDS = ['alarm', 'timer', 'calendar_event', 'open_app', 'call'];

function validEvent(event) {
  return event && typeof event.id === 'string' && event.id.length <= 120 &&
    KINDS.includes(event.kind) && STATUSES.includes(event.status) &&
    Number.isSafeInteger(event.at) && event.at >= 0;
}

async function readStore() {
  try {
    const stat = await fs.stat(HISTORY_PATH);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('phone_action_history_invalid');
    const parsed = JSON.parse(await fs.readFile(HISTORY_PATH, 'utf8'));
    if (parsed?.version !== 1 || !Array.isArray(parsed.events) ||
        parsed.events.length > MAX_EVENTS || !parsed.events.every(validEvent)) {
      throw new Error('phone_action_history_schema_invalid');
    }
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, events: [] };
    throw error;
  }
}

async function writeStore(store) {
  const payload = JSON.stringify(store);
  if (Buffer.byteLength(payload, 'utf8') > MAX_BYTES) throw new Error('phone_action_history_limit');
  await fs.mkdir(path.dirname(HISTORY_PATH), { recursive: true, mode: 0o700 });
  const temp = HISTORY_PATH + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
  try {
    await fs.writeFile(temp, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fs.rename(temp, HISTORY_PATH);
    await fs.chmod(HISTORY_PATH, 0o600);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

function serialize(operation) {
  const next = queue.then(operation, operation);
  queue = next.catch(() => {});
  return next;
}

/** Metadata-only journal: never store action parameters, phone numbers, titles or descriptions. */
export function recordNOVAPhoneAction(event) {
  if (!validEvent(event)) throw new Error('Invalid NOVA phone-action history event');
  return serialize(async () => {
    const store = await readStore();
    store.events.push({ id: event.id, kind: event.kind, status: event.status, at: event.at });
    store.events = store.events.slice(-MAX_EVENTS);
    await writeStore(store);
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
  return serialize(async () => {
    const store = await readStore();
    const latest = new Map();
    for (const event of store.events) latest.set(event.id, event);
    const interrupted = [];
    for (const event of latest.values()) {
      if (event.status === 'approved' || event.status === 'started') {
        interrupted.push({
          id: event.id,
          kind: event.kind,
          status: 'interrupted',
          at: Math.max(now, event.at)
        });
      }
    }
    if (interrupted.length) {
      store.events.push(...interrupted);
      store.events = store.events.slice(-MAX_EVENTS);
      await writeStore(store);
    }
    // Session tokens are process-local; clear defensively before accepting new actions.
    sessions.clear();
    return { recovered: interrupted.length };
  });
}

export async function listNOVAPhoneActionHistory({ limit = 100 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('History limit must be between 1 and 200');
  }
  const store = await readStore();
  return store.events.slice(-limit).reverse();
}

export async function createNOVAPhoneActionSession({ id, kind }) {
  if (typeof id !== 'string' || !id.trim() || id.length > 120 || !KINDS.includes(kind)) {
    throw new Error('Invalid phone-action session');
  }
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
  const allowed = {
    approved: ['started', 'failed'],
    started: ['completed', 'failed', 'handoff_ready']
  };
  if (!allowed[session.state]?.includes(status)) return { ok: false, reason: 'invalid-transition' };
  await recordNOVAPhoneAction({ id: session.id, kind: session.kind, status, at: Date.now() });
  session.state = status;
  if (TERMINAL_STATUSES.has(status)) sessions.delete(token);
  return { ok: true };
}
