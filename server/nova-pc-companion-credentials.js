import crypto from 'node:crypto';
import path from 'node:path';
import { readNOVAJsonFile, writeNOVAJsonFile, serializeNOVAFileWrite } from './nova-journal-store.js';
import { DATA_DIR } from './paths.js';

const STORE_PATH = path.resolve(process.env.NOVA_PC_CREDENTIAL_STORE_PATH || path.join(DATA_DIR, 'nova-pc-companion-credentials.json'));
const MAX_BYTES = 256 * 1024;
const MAX_CREDENTIALS = 100;
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const idPattern = /^[a-zA-Z0-9_-]{8,128}$/;
const uuidPattern = /^[0-9a-f-]{36}$/i;

function validRecord(record) {
  return record && typeof record === 'object' && !Array.isArray(record) &&
    Object.keys(record).length === 7 &&
    typeof record.id === 'string' && uuidPattern.test(record.id) &&
    typeof record.deviceId === 'string' && idPattern.test(record.deviceId) &&
    typeof record.deviceName === 'string' && record.deviceName.length >= 1 && record.deviceName.length <= 40 &&
    typeof record.tokenHash === 'string' && /^[a-f0-9]{64}$/.test(record.tokenHash) &&
    typeof record.createdAt === 'string' && Number.isFinite(Date.parse(record.createdAt)) &&
    (record.revokedAt === null || (typeof record.revokedAt === 'string' && Number.isFinite(Date.parse(record.revokedAt)))) &&
    typeof record.createdBy === 'string' && record.createdBy.length >= 1 && record.createdBy.length <= 100;
}

function validJournal(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 2 && value.version === 1 &&
    Array.isArray(value.credentials) && value.credentials.length <= MAX_CREDENTIALS &&
    value.credentials.every(validRecord) &&
    new Set(value.credentials.map(item => item.id)).size === value.credentials.length &&
    new Set(value.credentials.map(item => item.tokenHash)).size === value.credentials.length;
}

async function readJournal() {
  return readNOVAJsonFile(STORE_PATH, {
    maxBytes: MAX_BYTES,
    validate: validJournal,
    emptyValue: () => ({ version: 1, credentials: [] })
  });
}

async function writeJournal(journal) {
  if (!validJournal(journal)) throw new Error('PC credential journal schema invalid');
  try { await writeNOVAJsonFile(STORE_PATH, journal, MAX_BYTES); }
  catch (error) {
    if (error.message === 'journal_size_limit_exceeded') error.status = 507;
    throw error;
  }
}

function requireLocalPC(actor) {
  if (actor?.kind !== 'pc-local-user') {
    throw Object.assign(new Error('PC credentials can only be managed in the local PC Companion.'), { status: 403 });
  }
}

/**
 * Durable credential registry. Raw credentials are returned once at creation;
 * only SHA-256 hashes are persisted. A PC-local-user identity must be created
 * by the trusted local Companion process, never from phone API input.
 */
export function createNOVAPCCompanionCredentialRegistry({
  now = () => Date.now(),
  randomToken = () => 'npc_' + crypto.randomBytes(32).toString('base64url')
} = {}) {
  return Object.freeze({
    async issue({ deviceId, deviceName, actor } = {}) {
      requireLocalPC(actor);
      if (typeof deviceId !== 'string' || !idPattern.test(deviceId) ||
          typeof deviceName !== 'string' || !deviceName.trim() || deviceName.trim().length > 40) {
        throw Object.assign(new Error('Valid PC device identity is required.'), { status: 400 });
      }
      const token = randomToken();
      if (typeof token !== 'string' || !/^npc_[A-Za-z0-9_-]{40,128}$/.test(token)) {
        throw new TypeError('PC credential generator returned an invalid token');
      }
      const tokenHash = sha256(token);
      return serializeNOVAFileWrite(STORE_PATH, async () => {
        const journal = await readJournal();
        if (journal.credentials.length >= MAX_CREDENTIALS) {
          throw Object.assign(new Error('PC credential capacity reached.'), { status: 429 });
        }
        if (journal.credentials.some(item => item.deviceId === deviceId && item.revokedAt === null)) {
          throw Object.assign(new Error('This PC already has an active Companion credential.'), { status: 409 });
        }
        const record = {
          id: crypto.randomUUID(),
          deviceId,
          deviceName: deviceName.trim(),
          tokenHash,
          createdAt: new Date(now()).toISOString(),
          revokedAt: null,
          createdBy: clean(actor.id || actor.name || 'pc-local-user', 100)
        };
        journal.credentials.push(record);
        await writeJournal(journal);
        return { credential: publicRecord(record), token };
      });
    },

    async lookupByHash(tokenHash) {
      if (typeof tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHash)) return null;
      const journal = await readJournal();
      const record = journal.credentials.find(item => item.tokenHash === tokenHash);
      return record ? {
        id: record.id, deviceId: record.deviceId,
        revoked: record.revokedAt !== null
      } : null;
    },

    async revoke(credentialId, actor) {
      requireLocalPC(actor);
      if (typeof credentialId !== 'string' || !uuidPattern.test(credentialId)) {
        throw Object.assign(new Error('Valid credential ID is required.'), { status: 400 });
      }
      return serializeNOVAFileWrite(STORE_PATH, async () => {
        const journal = await readJournal();
        const record = journal.credentials.find(item => item.id === credentialId);
        if (!record) throw Object.assign(new Error('PC credential not found.'), { status: 404 });
        if (record.revokedAt === null) record.revokedAt = new Date(now()).toISOString();
        await writeJournal(journal);
        return publicRecord(record);
      });
    },

    async list(actor) {
      requireLocalPC(actor);
      const journal = await readJournal();
      return journal.credentials.map(publicRecord);
    }
  });
}

function publicRecord(record) {
  return {
    id: record.id, deviceId: record.deviceId, deviceName: record.deviceName,
    createdAt: record.createdAt, revokedAt: record.revokedAt
  };
}
