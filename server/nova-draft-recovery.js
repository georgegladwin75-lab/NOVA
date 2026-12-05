const VALID_KINDS = new Set(['email', 'sms', 'whatsapp']);
const TERMINAL_STATES = new Set(['failed', 'interrupted', 'sent', 'handoff_ready', 'cancelled', 'expired']);
const MAX_RECORDS = 500;

function validDraftRecord(draft) {
  return Boolean(
    draft &&
    typeof draft === 'object' &&
    !Array.isArray(draft) &&
    VALID_KINDS.has(draft.kind) &&
    typeof draft.to === 'string' &&
    typeof draft.body === 'string' &&
    Number.isFinite(draft.expires)
  );
}

/**
 * Recover a persisted draft map without ever making an in-flight action retryable.
 * A process that restarts while sending cannot know whether the remote side accepted it.
 */
export function recoverNOVADraftRecords(saved, now = Date.now()) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    return { records: {}, recoveredInterrupted: 0, discarded: 0 };
  }

  const entries = Object.entries(saved).slice(-MAX_RECORDS);
  const records = {};
  let recoveredInterrupted = 0;
  let discarded = Math.max(0, Object.keys(saved).length - entries.length);

  for (const [id, original] of entries) {
    if (!id || id.length > 160 || !validDraftRecord(original)) {
      discarded += 1;
      continue;
    }

    if (original.state === 'pending') {
      if (original.expires <= now) {
        records[id] = { ...original, state: 'expired', approvalToken: undefined, updatedAt: now };
      } else {
        records[id] = original;
      }
      continue;
    }

    if (original.state === 'sending') {
      // Never replay a send after a crash: its external outcome is unknowable.
      records[id] = {
        ...original,
        state: 'interrupted',
        approvalToken: undefined,
        interruptionReason: 'Server restarted while the action was in progress; delivery outcome is unknown.',
        updatedAt: now
      };
      recoveredInterrupted += 1;
      continue;
    }

    if (TERMINAL_STATES.has(original.state)) {
      records[id] = original.state === 'interrupted'
        ? { ...original, approvalToken: undefined }
        : original;
      continue;
    }

    discarded += 1;
  }

  return { records, recoveredInterrupted, discarded };
}
