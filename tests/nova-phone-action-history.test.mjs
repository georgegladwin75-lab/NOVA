import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-phone-history-'));
process.env.STORAGE_DIR = directory;
const history = await import('../server/nova-phone-action-history.js?test=1');

try {
  const token = await history.createNOVAPhoneActionSession({ id: 'phone-1', kind: 'alarm' });
  let events = await history.listNOVAPhoneActionHistory();
  assert.deepEqual(events.map(x => x.status), ['approved']);
  assert.equal(Object.keys(events[0]).sort().join(','), 'at,id,kind,status');

  assert.deepEqual(await history.advanceNOVAPhoneActionSession({ token, status: 'started' }), { ok: true });
  assert.deepEqual(await history.advanceNOVAPhoneActionSession({ token, status: 'completed' }), { ok: true });
  assert.deepEqual(await history.advanceNOVAPhoneActionSession({ token, status: 'failed' }), {
    ok: false, reason: 'session-invalid-or-expired'
  });
  events = await history.listNOVAPhoneActionHistory();
  assert.deepEqual(events.map(x => x.status), ['completed', 'started', 'approved']);
  assert.equal(JSON.stringify(events).includes('message'), false);

  const second = await history.createNOVAPhoneActionSession({ id: 'phone-2', kind: 'call' });
  assert.deepEqual(await history.advanceNOVAPhoneActionSession({ token: second, status: 'completed' }), {
    ok: false, reason: 'invalid-transition'
  });
  assert.deepEqual(await history.advanceNOVAPhoneActionSession({ token: second, status: 'started' }), { ok: true });
  assert.deepEqual(await history.advanceNOVAPhoneActionSession({ token: second, status: 'handoff_ready' }), { ok: true });
  assert.equal((await history.advanceNOVAPhoneActionSession({ token: second, status: 'failed' })).ok, false);

  await history.recordNOVAPhoneAction({
    id: 'phone-3', kind: 'call', status: 'started', at: Date.now(),
    number: '+15551234567', description: 'private event text'
  });
  const privacyCheck = JSON.stringify(await history.listNOVAPhoneActionHistory());
  assert.equal(privacyCheck.includes('+15551234567'), false);
  assert.equal(privacyCheck.includes('private event text'), false);
  console.log('NOVA phone-action history tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
