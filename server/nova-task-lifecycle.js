export function cancelNOVAAgentTask(task, auth) {
  if (auth?.kind !== 'master') {
    return { statusCode: 403, body: { error: 'Only the master device can cancel agent tasks.' } };
  }
  if (!task) {
    return { statusCode: 404, body: { error: 'Task not found or expired.' } };
  }
  if (['completed', 'failed', 'cancelled'].includes(task.status)) {
    return {
      statusCode: 409,
      body: { error: 'This task is already finished.', status: task.status }
    };
  }
  if (!task.controller || task.controller.signal.aborted) {
    return { statusCode: 409, body: { error: 'Cancellation is already in progress.' } };
  }

  task.status = 'cancelling';
  task.updatedAt = Math.max(Date.now(), task.createdAt || 0, task.updatedAt || 0);
  task.controller.abort();
  task.progress ||= [];
  task.progress.push({
    stage: 'cancelling',
    message: 'NOVA cancellation requested.',
    time: task.updatedAt
  });
  task.progress = task.progress.slice(-20);
  return { statusCode: 200, body: { taskId: task.id, status: task.status } };
}

export const TERMINAL_NOVA_TASK_STATES = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'expired']);

export function isTerminalNOVAAgentTask(task) {
  return Boolean(task && TERMINAL_NOVA_TASK_STATES.has(task.status));
}

/**
 * Active work must not disappear merely because its last progress update is old.
 * Only terminal tasks are eligible for TTL cleanup; invalid timestamps fail closed.
 */
export function shouldExpireNOVAAgentTask(task, now = Date.now(), ttlMs = 30 * 60 * 1000) {
  return Boolean(
    task &&
    isTerminalNOVAAgentTask(task) &&
    Number.isFinite(task.updatedAt) &&
    Number.isFinite(now) &&
    Number.isFinite(ttlMs) &&
    ttlMs >= 0 &&
    now - task.updatedAt > ttlMs
  );
}
