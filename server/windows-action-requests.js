// One-time, owner-bound approval requests for Windows Companion actions.
// Requests are memory-only and expire; a server restart invalidates them safely.
const requests = new Map();
const REQUEST_TTL_MS = 10 * 60 * 1000;
const ALLOWED_KINDS = new Set(['windows_create_text_file', 'windows_open_app']);

function requestError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function registerWindowsActionRequest({ id, ownerId, kind, params, now = Date.now() }) {
  if (typeof id !== 'string' || !id || id.length > 128 ||
      typeof ownerId !== 'string' || !ownerId || ownerId.length > 256 ||
      !ALLOWED_KINDS.has(kind) || !params || typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('Invalid Windows action approval request.');
  }

  for (const [key, value] of requests) {
    if (value.expiresAt <= now) requests.delete(key);
  }
  if (requests.has(id)) throw new Error('Duplicate Windows action approval request.');

  requests.set(id, {
    ownerId,
    kind,
    params: JSON.parse(JSON.stringify(params)),
    expiresAt: now + REQUEST_TTL_MS
  });
  return { id, expiresAt: now + REQUEST_TTL_MS };
}

export function consumeWindowsActionRequest({ id, ownerId, now = Date.now() }) {
  if (typeof id !== 'string' || !id || typeof ownerId !== 'string' || !ownerId) {
    throw requestError('A valid approval request is required.', 400);
  }
  const request = requests.get(id);
  if (!request) throw requestError('This approval request is missing, expired or already used. Ask NOVA to create a new proposal.', 404);
  if (request.ownerId !== ownerId) {
    throw requestError('This approval request belongs to another authenticated device.', 403);
  }

  // Consume before any external action so concurrent/replayed approvals cannot run twice.
  requests.delete(id);
  if (request.expiresAt <= now) {
    throw requestError('This approval request expired. Ask NOVA to create a new proposal.', 410);
  }
  return { kind: request.kind, params: request.params };
}

export const WINDOWS_ACTION_REQUEST_TTL_MS = REQUEST_TTL_MS;
