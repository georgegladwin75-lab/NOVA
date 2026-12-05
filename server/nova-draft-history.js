import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

const HISTORY_PATH = path.resolve(DATA_DIR, 'nova-draft-action-history.json');
const MAX_EVENTS = 500;
const MAX_BYTES = 256 * 1024;
let queue = Promise.resolve();

function validEvent(event) {
  return event && typeof event.id === 'string' && event.id.length <= 120 &&
    ['started', 'sent', 'handoff_ready', 'failed', 'interrupted'].includes(event.status) &&
    ['email', 'sms', 'whatsapp'].includes(event.kind) &&
    Number.isSafeInteger(event.at) && event.at >= 0 &&
    Number.isInteger(event.attachmentCount) && event.attachmentCount >= 0 &&
    event.attachmentCount <= 5;
}

async function readStore() {
  try {
    const stat = await fs.stat(HISTORY_PATH);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('draft_history_store_invalid');
    const parsed = JSON.parse(await fs.readFile(HISTORY_PATH, 'utf8'));
    if (parsed?.version !== 1 || !Array.isArray(parsed.events) ||
        parsed.events.length > MAX_EVENTS || !parsed.events.every(validEvent)) {
      throw new Error('draft_history_schema_invalid');
    }
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, events: [] };
    throw error;
  }
}

async function writeStore(store) {
  const payload = JSON.stringify(store);
  if (Buffer.byteLength(payload, 'utf8') > MAX_BYTES) throw new Error('draft_history_limit_reached');
  await fs.mkdir(path.dirname(HISTORY_PATH), { recursive: true, mode: 0o700 });
  const temp = HISTORY_PATH + '.' + process.pid + '.' + Date.now() + '.tmp';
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

/** Store outcome metadata only. Never persist recipient, subject, body or attachment paths. */
export function recordNOVADraftAction(event) {
  if (!validEvent(event)) throw new Error('Invalid NOVA draft history event');
  return serialize(async () => {
    const store = await readStore();
    store.events.push({
      id: event.id,
      kind: event.kind,
      status: event.status,
      at: event.at,
      attachmentCount: event.attachmentCount
    });
    store.events = store.events.slice(-MAX_EVENTS);
    await writeStore(store);
    return { recorded: true };
  });
}

export async function listNOVADraftActionHistory({ limit = 100 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('History limit must be between 1 and 200');
  }
  const store = await readStore();
  return store.events.slice(-limit).reverse();
}
