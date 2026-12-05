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
  // Concurrent writes from separate module instances share the same per-file queue.
  const parallelHistory = await import('../server/nova-phone-action-history.js?parallel-writer=1');
  await Promise.all(Array.from({ length: 30 }, (_, index) =>
    (index % 2 ? history : parallelHistory).recordNOVAPhoneAction({
      id: 'parallel-phone-' + index, kind: 'timer', status: 'completed', at: Date.now() + index
    })
  ));
  const parallelEvents = await history.listNOVAPhoneActionHistory({ limit: 200 });
  assert.equal(parallelEvents.filter(event => event.id.startsWith('parallel-phone-')).length, 30);

  const approvedToken = await history.createNOVAPhoneActionSession({ id: 'phone-approved-restart', kind: 'timer' });
  const startedToken = await history.createNOVAPhoneActionSession({ id: 'phone-started-restart', kind: 'calendar_event' });
  assert.deepEqual(await history.advanceNOVAPhoneActionSession({ token: startedToken, status: 'started' }), { ok: true });

  const recovery = await history.recoverInterruptedNOVAPhoneActions({ now: Date.now() + 1000 });
  assert.deepEqual(recovery, { recovered: 3 }, 'all latest approved/started action IDs must be interrupted');
  events = await history.listNOVAPhoneActionHistory();
  assert.equal(events.filter(x => x.status === 'interrupted').length, 3);
  assert.equal(events.find(x => x.id === 'phone-approved-restart')?.status, 'interrupted');
  assert.equal(events.find(x => x.id === 'phone-started-restart')?.status, 'interrupted');
  assert.equal(events.find(x => x.id === 'phone-3')?.status, 'interrupted');
  assert.deepEqual(await history.recoverInterruptedNOVAPhoneActions({ now: Date.now() + 2000 }), { recovered: 0 });
  assert.deepEqual(await history.advanceNOVAPhoneActionSession({ token: approvedToken, status: 'started' }), {
    ok: false, reason: 'session-invalid-or-expired'
  });

  // Active records survive history compaction even when hundreds of later terminal events arrive.
  const longLived = await history.createNOVAPhoneActionSession({ id: 'phone-long-lived', kind: 'timer' });
  await Promise.all(Array.from({ length: 600 }, (_, index) =>
    history.recordNOVAPhoneAction({
      id: 'terminal-' + index, kind: 'open_app', status: 'completed', at: Date.now() + index
    })
  ));
  assert.deepEqual(await history.recoverInterruptedNOVAPhoneActions({ now: Date.now() + 5000 }), { recovered: 1 });
  const compacted = await history.listNOVAPhoneActionHistory({ limit: 200 });
  assert.equal(compacted.some(event => event.id === 'phone-long-lived' && event.status === 'interrupted'), true);
  assert.equal(compacted.length, 200);

  // Unexpected persisted fields are rejected rather than surfaced by history APIs.
  const historyFile = path.join(directory, 'data', 'nova-phone-action-history.json');
  await fs.writeFile(historyFile, JSON.stringify({
    version: 1,
    events: [{ id: 'bad', kind: 'call', status: 'completed', at: Date.now(), phoneNumber: '+15551234567' }]
  }));
  await assert.rejects(() => history.listNOVAPhoneActionHistory(), /journal_schema_invalid/);
  await fs.writeFile(historyFile, JSON.stringify({ version: 1, events: [] }));

  const terminalToken = await history.createNOVAPhoneActionSession({ id: 'phone-terminal-restart', kind: 'open_app' });
  await history.advanceNOVAPhoneActionSession({ token: terminalToken, status: 'failed' });
  assert.deepEqual(await history.recoverInterruptedNOVAPhoneActions(), { recovered: 0 });
  console.log('NOVA phone-action history tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
