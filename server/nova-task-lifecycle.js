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
  task.updatedAt = Date.now();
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
