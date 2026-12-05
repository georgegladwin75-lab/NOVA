import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-action-approval-'));
process.env.NOVA_APPROVAL_RECEIPTS_PATH = path.join(directory, 'receipts.json');
const approval = await import('../server/nova-action-approval.js');

const secret = 'test-secret-that-is-at-least-32-bytes-long';
const action = {
  stepId: 'step-2',
  toolName: 'send_email',
  args: { to: 'person@example.org', subject: 'Hello', body: 'Approved text' },
  now: 1_000_000,
  ttlMs: 60_000,
  secret
};

try {
  const token = approval.createNOVAActionApproval(action);
  const valid = approval.verifyNOVAActionApproval(token, { ...action, now: 1_000_001 });
  assert.equal(valid.valid, true);
  assert.equal(valid.binding.stepId, 'step-2');

  assert.equal(approval.verifyNOVAActionApproval(token, {
    ...action, args: { ...action.args, to: 'attacker@example.org' }, now: 1_000_001
  }).reason, 'action-arguments-mismatch');
  assert.equal(approval.verifyNOVAActionApproval(token, {
    ...action, args: { ...action.args, subject: 'Changed subject' }, now: 1_000_001
  }).reason, 'action-arguments-mismatch');
  assert.equal(approval.verifyNOVAActionApproval(token, {
    ...action, args: { ...action.args, body: 'Changed message' }, now: 1_000_001
  }).reason, 'action-arguments-mismatch');
  assert.equal(approval.verifyNOVAActionApproval(token, {
    ...action, args: { ...action.args, attachments: ['different.pdf'] }, now: 1_000_001
  }).reason, 'action-arguments-mismatch');
  assert.equal(approval.verifyNOVAActionApproval(token, {
    ...action, toolName: 'delete_file', now: 1_000_001
  }).reason, 'action-identity-mismatch');
  assert.equal(approval.verifyNOVAActionApproval(token, {
    ...action, stepId: 'step-3', now: 1_000_001
  }).reason, 'action-identity-mismatch');
  assert.equal(approval.verifyNOVAActionApproval(token, {
    ...action, now: 1_060_000
  }).reason, 'expired-or-invalid-time');
  assert.equal(approval.verifyNOVAActionApproval(token + 'tampered', {
    ...action, now: 1_000_001
  }).valid, false);
  assert.equal(approval.verifyNOVAActionApproval('not-a-token', action).valid, false);
  assert.throws(() => approval.createNOVAActionApproval({ ...action, ttlMs: 60 * 60 * 1000 }), /lifetime/);
  assert.throws(() => approval.createNOVAActionApproval({ ...action, secret: 'short' }), /32 bytes/);
  assert.throws(() => approval.createNOVAActionApproval({ ...action, args: { constructor: { prototype: {} } } }), /invalid tool arguments/);

  const oneTimeToken = approval.createNOVAActionApproval({ ...action, stepId: 'one-time-step' });
  const expected = { ...action, stepId: 'one-time-step', now: 1_000_001 };
  const consumed = await approval.consumeNOVAActionApproval(oneTimeToken, expected);
  assert.equal(consumed.valid, true);
  assert.equal(consumed.consumed, true);
  assert.equal((await approval.consumeNOVAActionApproval(oneTimeToken, {
    ...expected, now: 1_000_002
  })).reason, 'approval-already-used');

  // A fresh module instance simulates a server process restart. The persisted
  // receipt must still reject replay while the approval token remains valid.
  const restarted = await import('../server/nova-action-approval.js?restart=1');
  assert.equal((await restarted.consumeNOVAActionApproval(oneTimeToken, {
    ...expected, now: 1_000_003
  })).reason, 'approval-already-used');

  // Phone actions are bound to their exact kind and parameters and can be consumed once.
  const phoneAction = { kind: 'alarm', params: { hour: 7, minutes: 30, message: 'NOVA' } };
  const phoneToken = approval.createNOVAActionApproval({
    stepId: 'phone-alarm-1',
    toolName: 'phone_action',
    args: phoneAction,
    ttlMs: 60_000
  });
  assert.equal(approval.verifyNOVAActionApproval(phoneToken, {
    stepId: 'phone-alarm-1', toolName: 'phone_action', args: phoneAction
  }).valid, true);
  assert.equal(approval.verifyNOVAActionApproval(phoneToken, {
    stepId: 'phone-alarm-1',
    toolName: 'phone_action',
    args: { ...phoneAction, params: { ...phoneAction.params, hour: 8 } }
  }).reason, 'action-arguments-mismatch');
  const phoneConsumed = await approval.consumeNOVAActionApproval(phoneToken, {
    stepId: 'phone-alarm-1', toolName: 'phone_action', args: phoneAction
  });
  assert.equal(phoneConsumed.valid, true);
  assert.equal((await approval.consumeNOVAActionApproval(phoneToken, {
    stepId: 'phone-alarm-1', toolName: 'phone_action', args: phoneAction
  })).reason, 'approval-already-used');

  // Duplicate module instances must share one atomic in-process consumption queue.
  const concurrentToken = approval.createNOVAActionApproval({ ...action, stepId: 'concurrent-one-time' });
  const concurrentExpected = { ...action, stepId: 'concurrent-one-time', now: 1_000_005 };
  const concurrentResults = await Promise.all([
    approval.consumeNOVAActionApproval(concurrentToken, concurrentExpected),
    restarted.consumeNOVAActionApproval(concurrentToken, concurrentExpected)
  ]);
  assert.equal(concurrentResults.filter(result => result.consumed === true).length, 1);
  assert.equal(concurrentResults.filter(result => result.reason === 'approval-already-used').length, 1);

  const corruptToken = approval.createNOVAActionApproval({ ...action, stepId: 'corrupt-store' });
  await fs.writeFile(process.env.NOVA_APPROVAL_RECEIPTS_PATH, '{broken json');
  assert.equal((await approval.consumeNOVAActionApproval(corruptToken, {
    ...action, stepId: 'corrupt-store', now: 1_000_004
  })).reason, 'approval-receipt-store-unavailable');

  console.log('NOVA exact-action approval and durable receipt tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
