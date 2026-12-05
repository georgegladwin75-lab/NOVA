import path from 'node:path';
import { DATA_DIR } from './paths.js';
import { readNOVAJsonFile, writeNOVAJsonFile, serializeNOVAFileWrite } from './nova-journal-store.js';

const HISTORY_PATH = path.resolve(DATA_DIR, 'nova-draft-action-history.json');
const MAX_EVENTS = 500;
const MAX_BYTES = 256 * 1024;

function validEvent(event) {
  return event && typeof event.id === 'string' && event.id.length <= 120 &&
    ['started', 'sent', 'handoff_ready', 'failed', 'interrupted'].includes(event.status) &&
    ['email', 'sms', 'whatsapp'].includes(event.kind) &&
    Number.isSafeInteger(event.at) && event.at >= 0 &&
    Number.isInteger(event.attachmentCount) && event.attachmentCount >= 0 && event.attachmentCount <= 5;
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

/** Store outcome metadata only. Never persist recipient, subject, body or attachment paths. */
export function recordNOVADraftAction(event) {
  if (!validEvent(event)) throw new Error('Invalid NOVA draft history event');
  return serializeNOVAFileWrite(HISTORY_PATH, async () => {
    const store = await readStore();
    store.events.push({
      id: event.id, kind: event.kind, status: event.status, at: event.at,
      attachmentCount: event.attachmentCount
    });
    store.events = store.events.slice(-MAX_EVENTS);
    await writeNOVAJsonFile(HISTORY_PATH, store, MAX_BYTES);
    return { recorded: true };
  });
}

export async function listNOVADraftActionHistory({ limit = 100 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error('History limit must be between 1 and 200');
  const store = await readStore();
  return store.events.slice(-limit).reverse();
}
