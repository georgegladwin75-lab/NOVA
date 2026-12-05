import { consumeNOVAActionApproval } from './nova-action-approval.js';

/**
 * Approval-gated outbound draft execution.
 * Dependencies are injected so the exact send boundary can be tested without
 * loading SMTP, WhatsApp, or any live messaging integration.
 */
export async function approveNOVADraftWithApproval({
  id,
  approvalToken,
  pending,
  waitForPendingDrafts,
  savePendingDraft,
  deletePendingDraft,
  sendApproved,
  buildAction,
  recordOutcome = async () => {},
  approving
}) {
  await waitForPendingDrafts();
  const draft = pending.get(id);

  if (!draft || draft.state !== 'pending' || draft.expires <= Date.now()) {
    const error = new Error('Draft expired, interrupted or already used');
    error.status = 404;
    throw error;
  }

  if (typeof approvalToken !== 'string' || !approvalToken || approvalToken !== draft.approvalToken) {
    const error = new Error('A valid approval for this exact draft is required. Prepare a new draft and approve it again.');
    error.status = 403;
    throw error;
  }

  if (approving.has(id)) {
    const error = new Error('This draft is already being processed');
    error.status = 409;
    throw error;
  }

  approving.add(id);
  let sendStarted = false;
  try {
    const consumed = await consumeNOVAActionApproval(approvalToken, {
      stepId: id,
      toolName: 'send_draft',
      args: buildAction(draft)
    });
    if (!consumed.valid || consumed.consumed !== true) {
      const error = new Error('This draft approval is invalid, expired, or already used. Prepare a new draft.');
      error.status = 403;
      throw error;
    }

    // Persist both the in-flight state and a metadata-only start event before
    // crossing the external side-effect boundary. If either write fails, do
    // not contact the transport.
    await savePendingDraft(id, { ...draft, state: 'sending' });
    await recordOutcome({ id, kind: draft.kind, status: 'started', at: Date.now(), attachmentCount: (draft.attachments || []).length });
    sendStarted = true;
    const result = await sendApproved(draft);
    await recordOutcome({ id, kind: draft.kind, status: 'sent', at: Date.now(), attachmentCount: (draft.attachments || []).length });
    await deletePendingDraft(id);
    return result;
  } catch (error) {
    if (pending.has(id)) {
      const status = sendStarted ? 'interrupted' : 'failed';
      await recordOutcome({ id, kind: draft.kind, status, at: Date.now(), attachmentCount: (draft.attachments || []).length }).catch(() => {});
      await savePendingDraft(id, {
        ...draft,
        state: status,
        approvalToken: undefined,
        ...(sendStarted ? { interruptionReason: 'The outbound transport ended without a confirmed result; do not retry automatically.' } : {})
      });
    }
    throw error;
  } finally {
    approving.delete(id);
  }
}
