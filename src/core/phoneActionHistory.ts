// On-device, privacy-preserving history for approved phone actions.
import { consumeLocalPhoneActionApproval } from './localPhoneActionApproval.ts'
// Session tokens are random and never included in the user-visible history.
const KEY = 'nova-phone-action-history-v1';
const MAX_EVENTS = 100;
const fallbackValues = new Map<string, string>();
const fallbackStorage = {
  getItem: (key: string) => fallbackValues.get(key) ?? null,
  setItem: (key: string, value: string) => { fallbackValues.set(key, value); },
};
function storage() {
  return typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage
    ? globalThis.localStorage
    : fallbackStorage;
}

export type PhoneActionStatus = 'approved' | 'started' | 'completed' | 'failed' | 'handoff_ready';
export type PhoneActionKind = 'alarm' | 'timer' | 'calendar_event' | 'open_app' | 'call';
export type PhoneActionEvent = {
  id: string;
  kind: PhoneActionKind;
  summary: string;
  status: PhoneActionStatus;
  createdAt: number;
  updatedAt: number;
  failureReason?: string;
};

type Session = { token: string; eventId: string };
type Journal = { version: 1; events: PhoneActionEvent[]; sessions: Session[] };

function emptyJournal(): Journal { return { version: 1, events: [], sessions: [] }; }

function readJournal(): Journal {
  try {
    const raw = storage().getItem(KEY);
    if (!raw) return emptyJournal();
    const parsed = JSON.parse(raw);
    if (parsed?.version !== 1 || !Array.isArray(parsed.events) || !Array.isArray(parsed.sessions)) return emptyJournal();
    return parsed as Journal;
  } catch { return emptyJournal(); }
}

function writeJournal(journal: Journal): void {
  journal.events = journal.events.slice(-MAX_EVENTS);
  const activeIds = new Set(journal.events.filter(e => e.status === 'approved' || e.status === 'started').map(e => e.id));
  journal.sessions = journal.sessions.filter(s => activeIds.has(s.eventId)).slice(-MAX_EVENTS);
  storage().setItem(KEY, JSON.stringify(journal));
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function authorizePhoneAction(input: {
  id: string; kind: PhoneActionKind; summary?: string; approvalToken: string; params: Record<string, unknown>;
}, now = Date.now()): { authorized: true; sessionToken: string } | { authorized: false; error: string } {
  if (!input.id || input.id.length > 120 || !input.approvalToken || input.approvalToken.length > 128) {
    return { authorized: false, error: 'A valid user-approved action is required.' };
  }
  if (!['alarm', 'timer', 'calendar_event', 'open_app', 'call'].includes(input.kind)) {
    return { authorized: false, error: 'Unsupported phone action.' };
  }
  if (!consumeLocalPhoneActionApproval({ token: input.approvalToken, id: input.id, kind: input.kind, params: input.params }, now)) {
    return { authorized: false, error: 'This phone-action approval is invalid, expired, changed, or already used.' };
  }
  const journal = readJournal();
  if (journal.events.some(event => event.id === input.id)) {
    return { authorized: false, error: 'This phone action has already been authorized.' };
  }
  const sessionToken = randomToken();
  journal.events.push({
    id: input.id,
    kind: input.kind,
    summary: String(input.summary || input.kind).replace(/[\u0000-\u001f]/g, ' ').slice(0, 240),
    status: 'approved',
    createdAt: now,
    updatedAt: now,
  });
  journal.sessions.push({ token: sessionToken, eventId: input.id });
  writeJournal(journal);
  return { authorized: true, sessionToken };
}

export function advancePhoneAction(input: {
  sessionToken: string; status: Exclude<PhoneActionStatus, 'approved'>; failureReason?: string;
}, now = Date.now()): { ok: true } | { ok: false; error: string } {
  const journal = readJournal();
  const session = journal.sessions.find(item => item.token === input.sessionToken);
  if (!session) return { ok: false, error: 'Phone-action session is invalid or expired.' };
  const event = journal.events.find(item => item.id === session.eventId);
  if (!event) return { ok: false, error: 'Phone-action history entry was not found.' };
  const terminal = ['completed', 'failed', 'handoff_ready'];
  if (terminal.includes(event.status)) return { ok: false, error: 'This phone action is already finished.' };
  const allowed = event.status === 'approved'
    ? input.status === 'started' || input.status === 'failed'
    : input.status === 'completed' || input.status === 'failed' || input.status === 'handoff_ready';
  if (!allowed) return { ok: false, error: 'Invalid phone-action status transition.' };
  event.status = input.status;
  event.updatedAt = now;
  if (input.status === 'failed') {
    const reason = String(input.failureReason || 'The action could not be completed.')
      .replace(/[\\u0000-\\u001f]/g, ' ')
      .replace(/https?:\\/\\/\\S+/gi, '[link]')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/gi, '[email]')
      .replace(/\\+?\\d[\\d ()-]{6,}\\d/g, '[number]')
      .slice(0, 180);
    event.failureReason = reason || 'The action could not be completed.';
  } else {
    delete event.failureReason;
  }
  writeJournal(journal);
  return { ok: true };
}

export function listPhoneActionHistory(limit = 30): PhoneActionEvent[] {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  return readJournal().events.slice(-safeLimit).reverse().map(event => ({ ...event }));
}
