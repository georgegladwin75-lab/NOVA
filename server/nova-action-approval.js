import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './paths.js';
import { normalizeNOVAToolArguments } from './nova-agent-engine.js';

const TOKEN_VERSION = 1;
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_TTL_MS = 15 * 60 * 1000;
const PROCESS_SECRET = randomBytes(32);
const MAX_RECEIPTS = 10000;
const MAX_RECEIPT_BYTES = 1024 * 1024;
const RECEIPT_PATH = path.resolve(
  process.env.NOVA_APPROVAL_RECEIPTS_PATH ||
  path.join(DATA_DIR, 'nova-action-approval-receipts.json')
);
let receiptQueue = Promise.resolve();

function secretBytes(secret) {
  const value = secret ?? process.env.NOVA_APPROVAL_SECRET;
  if (value === undefined || value === '') return PROCESS_SECRET;
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') < 32) {
    throw new Error('NOVA_APPROVAL_SECRET must contain at least 32 bytes');
  }
  return Buffer.from(value, 'utf8');
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  }
  return value;
}

function actionDigest(toolName, args) {
  const normalized = normalizeNOVAToolArguments(args);
  if (!normalized.valid) throw new Error('Cannot approve invalid tool arguments');
  const body = JSON.stringify({ toolName: String(toolName), args: stableValue(normalized.args) });
  return createHash('sha256').update(body).digest('hex');
}

function sign(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest();
}

function validReceiptStore(value) {
  return value?.version === 1 && Array.isArray(value.receipts) &&
    value.receipts.length <= MAX_RECEIPTS &&
    value.receipts.every(item =>
      item && typeof item.nonce === 'string' && /^[0-9a-f]{32}$/.test(item.nonce) &&
      Number.isSafeInteger(item.expiresAt) && item.expiresAt >= 0 &&
      Number.isSafeInteger(item.consumedAt) && item.consumedAt >= 0
    );
}

async function readReceipts() {
  try {
    const stat = await fs.stat(RECEIPT_PATH);
    if (!stat.isFile() || stat.size > MAX_RECEIPT_BYTES) {
      throw new Error('approval_receipt_store_size_or_type_invalid');
    }
    const parsed = JSON.parse(await fs.readFile(RECEIPT_PATH, 'utf8'));
    if (!validReceiptStore(parsed)) throw new Error('approval_receipt_store_schema_invalid');
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, receipts: [] };
    throw error;
  }
}

async function writeReceipts(store) {
  const payload = JSON.stringify(store);
  if (Buffer.byteLength(payload, 'utf8') > MAX_RECEIPT_BYTES ||
      store.receipts.length > MAX_RECEIPTS) {
    throw new Error('approval_receipt_store_limit_reached');
  }
  await fs.mkdir(path.dirname(RECEIPT_PATH), { recursive: true, mode: 0o700 });
  const temp = RECEIPT_PATH + '.' + process.pid + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    await fs.writeFile(temp, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fs.rename(temp, RECEIPT_PATH);
    await fs.chmod(RECEIPT_PATH, 0o600);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

function serializeReceiptWrite(operation) {
  const next = receiptQueue.then(operation, operation);
  receiptQueue = next.catch(() => {});
  return next;
}

/**
 * Creates a short-lived, server-signed approval capability bound to one exact
 * step ID, tool name, and normalized argument object. It does not itself
 * authorize execution; the application must call it only after user approval.
 */
export function createNOVAActionApproval({
  stepId, toolName, args, now = Date.now(), ttlMs = DEFAULT_TTL_MS, secret
} = {}) {
  if (typeof stepId !== 'string' || !stepId.trim() || stepId.length > 100) {
    throw new Error('A valid plan step ID is required');
  }
  if (typeof toolName !== 'string' || !toolName.trim() || toolName.length > 128) {
    throw new Error('A valid tool name is required');
  }
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid approval time');
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > MAX_TTL_MS) {
    throw new Error('Approval lifetime is outside the allowed range');
  }
  const payload = {
    v: TOKEN_VERSION,
    stepId,
    toolName,
    actionDigest: actionDigest(toolName, args),
    issuedAt: now,
    expiresAt: now + ttlMs,
    nonce: randomBytes(16).toString('hex')
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = sign(encoded, secretBytes(secret)).toString('base64url');
  return encoded + '.' + signature;
}

/** Returns a verified binding only when the supplied action is equivalent after safe normalization. */
export function verifyNOVAActionApproval(token, {
  stepId, toolName, args, now = Date.now(), secret
} = {}) {
  try {
    if (typeof token !== 'string' || token.length > 4096) return { valid: false, reason: 'invalid-token' };
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return { valid: false, reason: 'invalid-token' };
    const expected = sign(parts[0], secretBytes(secret));
    const supplied = Buffer.from(parts[1], 'base64url');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return { valid: false, reason: 'invalid-signature' };
    }
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (payload?.v !== TOKEN_VERSION || typeof payload.nonce !== 'string' ||
        !/^[0-9a-f]{32}$/.test(payload.nonce) ||
        !Number.isSafeInteger(payload.issuedAt) ||
        !Number.isSafeInteger(payload.expiresAt) ||
        payload.expiresAt <= payload.issuedAt ||
        payload.expiresAt - payload.issuedAt > MAX_TTL_MS ||
        typeof payload.actionDigest !== 'string' ||
        !/^[0-9a-f]{64}$/.test(payload.actionDigest)) {
      return { valid: false, reason: 'invalid-payload' };
    }
    if (!Number.isSafeInteger(now) || now < payload.issuedAt || now >= payload.expiresAt) {
      return { valid: false, reason: 'expired-or-invalid-time' };
    }
    if (payload.stepId !== stepId || payload.toolName !== toolName) {
      return { valid: false, reason: 'action-identity-mismatch' };
    }
    if (payload.actionDigest !== actionDigest(toolName, args)) {
      return { valid: false, reason: 'action-arguments-mismatch' };
    }
    return {
      valid: true,
      binding: {
        stepId: payload.stepId,
        toolName: payload.toolName,
        issuedAt: payload.issuedAt,
        expiresAt: payload.expiresAt,
        nonce: payload.nonce
      }
    };
  } catch {
    return { valid: false, reason: 'invalid-approval' };
  }
}

/**
 * Durable one-time consumption for a single server process. The receipt is
 * persisted before success is returned. Corrupt/unwritable storage fails closed.
 * The serialized queue is not a cross-process or distributed lock.
 */
export async function consumeNOVAActionApproval(token, expected) {
  const checked = verifyNOVAActionApproval(token, expected);
  if (!checked.valid) return checked;
  return serializeReceiptWrite(async () => {
    try {
      const now = expected?.now ?? Date.now();
      const store = await readReceipts();
      store.receipts = store.receipts.filter(item => item.expiresAt > now);
      if (store.receipts.some(item => item.nonce === checked.binding.nonce)) {
        return { valid: false, reason: 'approval-already-used' };
      }
      if (store.receipts.length >= MAX_RECEIPTS) {
        return { valid: false, reason: 'approval-receipt-capacity-reached' };
      }
      store.receipts.push({
        nonce: checked.binding.nonce,
        expiresAt: checked.binding.expiresAt,
        consumedAt: now
      });
      await writeReceipts(store);
      return { ...checked, consumed: true };
    } catch {
      return { valid: false, reason: 'approval-receipt-store-unavailable' };
    }
  });
}
