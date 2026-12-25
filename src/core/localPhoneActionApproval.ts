// Short-lived, one-time internal authorization capabilities for exact phone actions.
// Routine actions may receive one automatically; sensitive calls still require user confirmation.
// Each capability is bound to the exact action ID, kind, and parameters.
type ActionKind = 'alarm' | 'timer' | 'calendar_event' | 'open_app' | 'call';
type PendingApproval = { id: string; kind: ActionKind; fingerprint: string; expiresAt: number };
const pending = new Map<string, PendingApproval>();
const TTL_MS = 60_000;
const MAX_PENDING = 100;

function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map(key => JSON.stringify(key) + ':' + stable(record[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}
function fingerprint(id: string, kind: ActionKind, params: Record<string, unknown>): string {
  return stable({ id, kind, params });
}
function randomToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function issueLocalPhoneActionApproval(input: {
  id: string; kind: ActionKind; params: Record<string, unknown>;
}, now = Date.now()): string {
  if (!input.id || input.id.length > 120 || !input.params || typeof input.params !== 'object' || Array.isArray(input.params)) {
    throw new Error('Invalid phone action approval request.');
  }
  for (const [token, item] of pending) if (item.expiresAt <= now) pending.delete(token);
  while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value as string);
  const token = randomToken();
  pending.set(token, {
    id: input.id,
    kind: input.kind,
    fingerprint: fingerprint(input.id, input.kind, input.params),
    expiresAt: now + TTL_MS,
  });
  return token;
}

export function consumeLocalPhoneActionApproval(input: {
  token: string; id: string; kind: ActionKind; params: Record<string, unknown>;
}, now = Date.now()): boolean {
  if (typeof input.token !== 'string' || !input.token) return false;
  const approval = pending.get(input.token);
  pending.delete(input.token);
  if (!approval || approval.expiresAt <= now) return false;
  return approval.id === input.id &&
    approval.kind === input.kind &&
    approval.fingerprint === fingerprint(input.id, input.kind, input.params);
}
