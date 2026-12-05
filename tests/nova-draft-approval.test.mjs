import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-draft-approval-'));
process.env.NOVA_APPROVAL_RECEIPTS_PATH = path.join(directory, 'receipts.json');
const approval = await import('../server/nova-action-approval.js');
const { approveNOVADraftWithApproval } = await import('../server/nova-draft-approval.js');

const draft = {
  kind: 'email',
  to: 'person@example.org',
  subject: 'Test',
  body: 'Exact approved body',
  attachments: [],
  expires: Date.now() + 60_000,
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
  const id = 'draft-' + Math.random().toString(16).slice(2);
  const value = { ...draft };
  value.approvalToken = approval.createNOVAActionApproval({
    stepId: id,
    toolName: 'send_draft',
    args: action(value),
    ttlMs: 60_000
  });
  const pending = new Map([[id, value]]);
  const calls = { send: 0, save: [], deleted: 0, outcomes: [] };
  const approving = new Set();
  const deps = {
    id,
    approvalToken: value.approvalToken,
    pending,
    waitForPendingDrafts: async () => {},
    savePendingDraft: async (key, saved) => {
      calls.save.push(saved);
      pending.set(key, saved);
    },
    deletePendingDraft: async key => {
      calls.deleted++;
      pending.delete(key);
      return true;
    },
    sendApproved: async () => {
      calls.send++;
      return { ok: true };
    },
    buildAction: action,
    recordOutcome: async event => { calls.outcomes.push(event); },
    approving,
    ...overrides
  };
  return { deps, calls, pending, approving, id };
}

async function expectRejectedWithoutSend(deps, calls, status) {
  await assert.rejects(() => approveNOVADraftWithApproval(deps), error => error.status === status);
  assert.equal(calls.send, 0, 'message transport must not be called');
}

try {
  {
    const { deps, calls } = fixture({ approvalToken: '' });
    await expectRejectedWithoutSend(deps, calls, 403);
  }
  {
    const { deps, calls } = fixture({ approvalToken: 'different-token' });
    await expectRejectedWithoutSend(deps, calls, 403);
  }
  {
    const { deps, calls, id } = fixture();
    await approval.consumeNOVAActionApproval(deps.approvalToken, {
      stepId: id,
      toolName: 'send_draft',
      args: action(draft)
    });
    await expectRejectedWithoutSend(deps, calls, 403);
  }
  {
    const { deps, calls, pending } = fixture();
    const result = await approveNOVADraftWithApproval(deps);
    assert.deepEqual(result, { ok: true });
    assert.equal(calls.send, 1);
    assert.equal(calls.deleted, 1);
    assert.equal(pending.has(deps.id), false);
    assert.equal(calls.save[0].state, 'sending');
    assert.equal(calls.outcomes.length, 2);
    assert.equal(calls.outcomes[0].status, 'started');
    assert.equal(calls.outcomes[1].status, 'handoff_ready');
    assert.equal(calls.outcomes[1].kind, 'email');
    assert.equal(Object.hasOwn(calls.outcomes[0], 'to'), false);
    assert.equal(Object.hasOwn(calls.outcomes[0], 'body'), false);
  }
  {
    const { deps, calls, pending } = fixture({
      sendApproved: async () => { calls.send++; return { mode: 'sent' }; }
    });
    await approveNOVADraftWithApproval(deps);
    assert.equal(calls.outcomes[1].status, 'sent', 'confirmed transport send is distinct from a compose-link handoff');
    assert.equal(pending.has(deps.id), false);
  }

  {
    const { deps, calls, approving } = fixture();
    approving.add(deps.id);
    await expectRejectedWithoutSend(deps, calls, 409);
  }
  {
    const { deps, calls, pending } = fixture({
      sendApproved: async () => { calls.send++; throw new Error('transport outcome unknown'); }
    });
    await assert.rejects(() => approveNOVADraftWithApproval(deps), /transport outcome unknown/);
    assert.equal(calls.send, 1);
    assert.equal(pending.get(deps.id).state, 'interrupted');
    assert.equal(pending.get(deps.id).approvalToken, undefined);
    assert.equal(calls.outcomes.length, 2);
    assert.equal(calls.outcomes[0].status, 'started');
    assert.equal(calls.outcomes[1].status, 'interrupted');
    assert.equal(Object.hasOwn(calls.outcomes[0], 'to'), false);
  }

{
  let sendCalled = false;
  let outcomeCalls = 0;
  const { deps, calls, pending } = fixture({
    sendApproved: async () => { sendCalled = true; },
    recordOutcome: async event => {
      outcomeCalls++;
      if (event.status === 'started') throw new Error('journal unavailable');
      calls.outcomes.push(event);
    }
  });
  await assert.rejects(() => approveNOVADraftWithApproval(deps), /journal unavailable/);
  assert.equal(sendCalled, false, 'transport must not start unless the start record is durable');
  assert.equal(pending.get(deps.id).state, 'failed');
  assert.equal(outcomeCalls, 2, 'failed attempt should be recorded after start journaling fails');
}

  console.log('NOVA outbound draft approval boundary tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
