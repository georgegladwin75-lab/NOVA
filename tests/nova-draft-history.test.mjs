import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-draft-history-'));
process.env.NOVA_DATA_DIR = directory;
process.env.DATA_DIR = directory;
const { recordNOVADraftAction, listNOVADraftActionHistory } =
  await import('../server/nova-draft-history.js');

try {
  await recordNOVADraftAction({
    id: 'draft-a', kind: 'email', status: 'sent', at: 1000, attachmentCount: 1
  });
  await recordNOVADraftAction({
    id: 'draft-b', kind: 'whatsapp', status: 'interrupted', at: 2000, attachmentCount: 0,
    to: 'must-not-be-stored', body: 'private message'
  });
  const events = await listNOVADraftActionHistory();
  assert.equal(events.length, 2);
  assert.equal(events[0].id, 'draft-b');
  assert.equal(events[0].status, 'interrupted');
  assert.equal(Object.hasOwn(events[0], 'to'), false);
  assert.equal(Object.hasOwn(events[0], 'body'), false);
  await assert.rejects(() => recordNOVADraftAction({
    id: 'draft-c', kind: 'email', status: 'pending', at: 3000, attachmentCount: 0
  }));
  await assert.rejects(() => listNOVADraftActionHistory({ limit: 201 }));
  console.log('NOVA outbound draft history tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
