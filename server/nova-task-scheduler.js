/**
 * Bounded FIFO scheduler for background NOVA agent tasks.
 * Limits simultaneous model/tool work and prevents request bursts from
 * starting every accepted task at once.
 */
export function createNOVAAgentTaskScheduler({
  maxConcurrent = 2,
  maxQueued = 48,
  onError = error => console.error('[NOVA task scheduler] Unhandled task error:', error?.message || error)
} = {}) {
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 16) {
    throw new TypeError('maxConcurrent must be an integer from 1 to 16');
  }
  if (!Number.isSafeInteger(maxQueued) || maxQueued < 0 || maxQueued > 1000) {
    throw new TypeError('maxQueued must be an integer from 0 to 1000');
  }
  if (typeof onError !== 'function') throw new TypeError('onError must be a function');

  const queue = [];
  const queuedIds = new Set();
  const activeIds = new Set();
  let active = 0;
  let scheduled = false;

  function pump() {
    scheduled = false;
    while (active < maxConcurrent && queue.length) {
      const entry = queue.shift();
      queuedIds.delete(entry.id);
      activeIds.add(entry.id);
      active += 1;
      Promise.resolve()
        .then(entry.run)
        .catch(async error => {
          // A faulty observer must not turn a handled task failure into an
          // unhandled rejection or prevent the scheduler from draining.
          try {
            await onError(error, entry.task);
          } catch (handlerError) {
            try {
              console.error(
                '[NOVA task scheduler] Error handler failed:',
                handlerError?.message || handlerError
              );
            } catch {
              // Logging is best-effort; lifecycle cleanup must still run.
            }
          }
        })
        .finally(() => {
          active -= 1;
          activeIds.delete(entry.id);
          schedule();
        });
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setImmediate(pump);
  }

  return {
    enqueue(task, run) {
      if (!task || typeof task.id !== 'string' || !task.id || typeof run !== 'function') {
        throw new TypeError('A task ID and run callback are required');
      }
      if (queuedIds.has(task.id) || activeIds.has(task.id)) return false;
      if (queue.length >= maxQueued) return false;
      queue.push({ id: task.id, task, run });
      queuedIds.add(task.id);
      schedule();
      return true;
    },
    cancel(taskId) {
      const index = queue.findIndex(entry => entry.id === taskId);
      if (index < 0) return false;
      queue.splice(index, 1);
      queuedIds.delete(taskId);
      return true;
    },
    getSnapshot() {
      return { active, queued: queue.length, maxConcurrent, maxQueued };
    }
  };
}
