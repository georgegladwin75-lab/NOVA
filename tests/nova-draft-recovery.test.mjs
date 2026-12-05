import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverNOVADraftRecords } from '../server/nova-draft-recovery.js';

const now = 1_800_000_000_000;
const draft = (state, extra = {}) => ({
  kind: 'email',
  to: 'person@example.com',
  subject: 'Hello',
  body: 'Test',
  attachments: [],
  approvalToken: 'secret-token',
  expires: now + 60_000,
  state,
  ...extra
});

test('pending drafts remain approvable after a clean restart', () => {
  const result = recoverNOVADraftRecords({ a: draft('pending') }, now);
  assert.equal(result.records.a.state, 'pending');
  assert.equal(result.records.a.approvalToken, 'secret-token');
});

test('in-flight sends become interrupted and lose their approval token', () => {
  const result = recoverNOVADraftRecords({ a: draft('sending') }, now);
  assert.equal(result.records.a.state, 'interrupted');
  assert.equal(result.records.a.approvalToken, undefined);
  assert.match(result.records.a.interruptionReason, /outcome is unknown/i);
  assert.equal(result.recoveredInterrupted, 1);
});

test('expired pending drafts become terminal instead of disappearing', () => {
  const result = recoverNOVADraftRecords({ a: draft('pending', { expires: now - 1 }) }, now);
  assert.equal(result.records.a.state, 'expired');
  assert.equal(result.records.a.approvalToken, undefined);
});

test('failed, interrupted and cancelled records are retained but never re-armed', () => {
  const result = recoverNOVADraftRecords({
    a: draft('failed'),
    b: draft('interrupted'),
    c: draft('cancelled')
  }, now);
  assert.equal(result.records.a.state, 'failed');
  assert.equal(result.records.b.state, 'interrupted');
  assert.equal(result.records.b.approvalToken, undefined);
  assert.equal(result.records.c.state, 'cancelled');
});

test('handoff-ready drafts remain terminal and are never retried', () => {
  const result = recoverNOVADraftRecords({ a: draft('handoff_ready') }, now);
  assert.equal(result.records.a.state, 'handoff_ready');
  assert.equal(result.records.a.approvalToken, 'secret-token');
  assert.equal(result.recoveredInterrupted, 0);
  assert.equal(result.discarded, 0);
});

test('invalid records and unsupported states are discarded', () => {
  const result = recoverNOVADraftRecords({
    bad: { state: 'pending', kind: 'email' },
    unknown: draft('retry'),
    valid: draft('pending')
  }, now);
  assert.deepEqual(Object.keys(result.records), ['valid']);
  assert.equal(result.discarded, 2);
});

test('non-object stores are rejected safely', () => {
  assert.deepEqual(recoverNOVADraftRecords([], now), {
    records: {}, recoveredInterrupted: 0, discarded: 0
  });
});

test('recovery is bounded to the newest 500 stored records', () => {
  const saved = Object.fromEntries(Array.from({ length: 510 }, (_, i) => [
    String(i), draft('failed', { updatedAt: i })
  ]));
  const result = recoverNOVADraftRecords(saved, now);
  assert.equal(Object.keys(result.records).length, 500);
  assert.equal(result.discarded, 10);
});
