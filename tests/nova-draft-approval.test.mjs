import assert from 'node:assert/strict';
import { approveNOVADraftWithApproval } from '../server/nova-draft-approval.js';

const draft = {
  kind: 'email',
  to: 'person@example.org',
  subject: 'Test',
  body: 'Exact approved body',
  attachments: [],
  expires: Date.now() + 60_000,
  approvalToken: 'token-for-this-draft',
  state: 'pending'
};
const action = value => ({
  kind: value.kind,
  to: value.to,
  subject: value.subject,
  body: value.body,
  attachments: value.attachments
});

function fixture(overrides = {}) {
  const pending = new Map([['draft-1', { ...draft }]]);
  const calls = { send: 0, save: [], deleted: 0, consumed: 0 };
  const approving = new Set();
  const deps = {
    id: 'draft-1',
    approvalToken: draft.approvalToken,
    pending,
    waitForPendingDrafts: async () => {},
    savePendingDraft: async (id, value) => {
      calls.save.push(value);
      pending.set(id, value);
    },
    deletePendingDraft: async id => {
      calls.deleted++;
      pending.delete(id);
      return true;
    },
    sendApproved: async () => {
      calls.send++;
      return { ok: true };
    },
    buildAction: action,
    approving,
    ...overrides
  };
  return { deps, calls, pending, approving };
}

async function expectRejectedWithoutSend(deps, calls, status) {
  await assert.rejects(() => approveNOVADraftWithApproval(deps), error => error.status === status);
  assert.equal(calls.send, 0, 'message transport must not be called');
}

{
  const { deps, calls } = fixture({ approvalToken: '' });
  await expectRejectedWithoutSend(deps, calls, 403);
}
{
  const { deps, calls } = fixture({ approvalToken: 'different-token' });
  await expectRejectedWithoutSend(deps, calls, 403);
}
{
  const { deps, calls } = fixture({
    approvalToken: 'token-for-this-draft',
    sendApproved: async () => { calls.send++; return { ok: true }; }
  });
  // Simulate a replayed/invalid receipt from the durable approval ledger.
  const original = await import('../server/nova-action-approval.js');
  const saved = original.consumeNOVAActionApproval;
  // The helper imports the ledger directly; use a real invalid token to exercise rejection.
  deps.approvalToken = 'tampered-token';
  await expectRejectedWithoutSend(deps, calls, 403);
}
{
  const { deps, calls, pending } = fixture();
  const result = await approveNOVADraftWithApproval(deps);
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.send, 1);
  assert.equal(calls.deleted, 1);
  assert.equal(pending.has('draft-1'), false);
  assert.equal(calls.save[0].state, 'sending');
}
{
  const { deps, calls, approving } = fixture();
  approving.add('draft-1');
  await expectRejectedWithoutSend(deps, calls, 409);
}
{
  const { deps, calls, pending } = fixture({
    sendApproved: async () => { calls.send++; throw new Error('transport outcome unknown'); }
  });
  await assert.rejects(() => approveNOVADraftWithApproval(deps), /transport outcome unknown/);
  assert.equal(calls.send, 1);
  assert.equal(pending.get('draft-1').state, 'failed');
  assert.equal(pending.get('draft-1').approvalToken, undefined);
}
console.log('NOVA outbound draft approval boundary tests passed.');
