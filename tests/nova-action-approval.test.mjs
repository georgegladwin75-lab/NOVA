import assert from 'node:assert/strict';
import {
  createNOVAActionApproval,
  verifyNOVAActionApproval,
  consumeNOVAActionApproval
} from '../server/nova-action-approval.js';

const secret = 'test-secret-that-is-at-least-32-bytes-long';
const action = {
  stepId: 'step-2',
  toolName: 'send_email',
  args: { to: 'person@example.org', subject: 'Hello', body: 'Approved text' },
  now: 1_000_000,
  ttlMs: 60_000,
  secret
};
const token = createNOVAActionApproval(action);
const valid = verifyNOVAActionApproval(token, { ...action, now: 1_000_001 });
assert.equal(valid.valid, true);
assert.equal(valid.binding.stepId, 'step-2');

assert.equal(verifyNOVAActionApproval(token, {
  ...action, args: { ...action.args, to: 'attacker@example.org' }, now: 1_000_001
}).reason, 'action-arguments-mismatch');
assert.equal(verifyNOVAActionApproval(token, {
  ...action, toolName: 'delete_file', now: 1_000_001
}).reason, 'action-identity-mismatch');
assert.equal(verifyNOVAActionApproval(token, {
  ...action, stepId: 'step-3', now: 1_000_001
}).reason, 'action-identity-mismatch');
assert.equal(verifyNOVAActionApproval(token, {
  ...action, now: 1_060_000
}).reason, 'expired-or-invalid-time');
assert.equal(verifyNOVAActionApproval(token + 'tampered', {
  ...action, now: 1_000_001
}).valid, false);
assert.equal(verifyNOVAActionApproval('not-a-token', action).valid, false);
assert.throws(() => createNOVAActionApproval({ ...action, ttlMs: 60 * 60 * 1000 }), /lifetime/);
assert.throws(() => createNOVAActionApproval({ ...action, secret: 'short' }), /32 bytes/);
assert.throws(() => createNOVAActionApproval({ ...action, args: { constructor: { prototype: {} } } }), /invalid tool arguments/);

console.log('NOVA exact-action approval binding tests passed.');

const oneTimeToken = createNOVAActionApproval({ ...action, stepId: 'one-time-step' });
const consumed = consumeNOVAActionApproval(oneTimeToken, {
  ...action, stepId: 'one-time-step', now: 1_000_001
});
assert.equal(consumed.valid, true);
assert.equal(consumed.consumed, true);
assert.equal(consumeNOVAActionApproval(oneTimeToken, {
  ...action, stepId: 'one-time-step', now: 1_000_002
}).reason, 'approval-already-used');
