const MAX_PROGRESS_EVENTS = 20;
const MAX_STAGE_LENGTH = 40;
const MAX_MESSAGE_LENGTH = 160;

export function appendNOVAAgentTaskProgress(task, update, now = Date.now()) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    throw new TypeError('NOVA task progress requires a task record');
  }
  if (!Number.isFinite(now)) {
    throw new TypeError('NOVA task progress time must be finite');
  }
  const createdAt = Number.isFinite(task.createdAt) ? task.createdAt : 0;
  const updatedAt = Number.isFinite(task.updatedAt) ? task.updatedAt : 0;
  const time = Math.max(now, createdAt, updatedAt);
  const stage = typeof update?.stage === 'string' && /^[a-z0-9_-]{1,40}$/i.test(update.stage)
    ? update.stage
    : 'working';
  const message = typeof update?.message === 'string'
    ? update.message.slice(0, MAX_MESSAGE_LENGTH)
    : 'Task progress updated.';

  task.updatedAt = time;
  if (!Array.isArray(task.progress)) task.progress = [];
  task.progress.push({ stage, message, time });
  task.progress = task.progress.slice(-MAX_PROGRESS_EVENTS);
  return time;
}
