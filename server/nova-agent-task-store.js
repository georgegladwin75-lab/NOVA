import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './paths.js';

const STORE_PATH = path.join(DATA_DIR, 'nova-agent-tasks.json');
const MAX_STORE_BYTES = 64 * 1024;
const MAX_TASKS = 50;
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'expired']);
const ACTIVE = new Set(['queued', 'running', 'cancelling']);
const VALID_STATUSES = new Set([...ACTIVE, ...TERMINAL]);
const SAFE_STAGE = /^[a-z0-9_-]{1,40}$/i;
let writeQueue = Promise.resolve();

function isValidRecord(record) {
  return Boolean(
    record && typeof record === 'object' && !Array.isArray(record) &&
    typeof record.id === 'string' && record.id.length > 0 && record.id.length <= 80 &&
    VALID_STATUSES.has(record.status) &&
    Number.isFinite(record.createdAt) && Number.isFinite(record.updatedAt) &&
    record.createdAt <= record.updatedAt &&
    Array.isArray(record.progress) && record.progress.length <= 20 &&
    record.progress.every(item =>
      item && typeof item === 'object' && !Array.isArray(item) &&
      typeof item.stage === 'string' && SAFE_STAGE.test(item.stage) &&
      Number.isFinite(item.time) && item.time >= record.createdAt &&
      item.time <= record.updatedAt
    )
  );
}

function toStoredRecord(task) {
  if (!task || typeof task !== 'object' || Array.isArray(task) ||
      typeof task.id !== 'string' || task.id.length < 1 || task.id.length > 80 ||
      !VALID_STATUSES.has(task.status) ||
      !Number.isFinite(task.createdAt) || !Number.isFinite(task.updatedAt) ||
      task.createdAt > task.updatedAt) {
    throw new Error('NOVA task store received an invalid task record');
  }

  const progress = Array.isArray(task.progress) ? task.progress.slice(-20) : [];
  const record = {
    id: task.id,
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    progress: progress.map(item => {
      if (!item || typeof item !== 'object' || !Number.isFinite(item.time) ||
          item.time < task.createdAt || item.time > task.updatedAt) {
        throw new Error('NOVA task store received invalid progress metadata');
      }
      const stage = typeof item.stage === 'string' && SAFE_STAGE.test(item.stage)
        ? item.stage
        : 'working';
      return { stage, time: item.time };
    })
  };

  if (!isValidRecord(record)) {
    throw new Error('NOVA task store received an invalid task record');
  }
  return record;
}

async function writeSnapshot(records) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const payload = JSON.stringify({ version: 1, tasks: records.slice(-MAX_TASKS) });
  if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) {
    throw new Error('NOVA task store exceeds its size limit');
  }
  const tempPath = `${STORE_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`;
  let handle;
  try {
    handle = await fs.open(tempPath, 'wx', 0o600);
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(tempPath, STORE_PATH);
    await fs.chmod(STORE_PATH, 0o600);
  } finally {
    if (handle) await handle.close().catch(() => {});
    await fs.rm(tempPath, { force: true }).catch(() => {});
  }
}

export function persistNOVAAgentTasks(tasks) {
  const records = Array.from(tasks || [], toStoredRecord).slice(-MAX_TASKS);
  const ids = new Set(records.map(record => record.id));
  if (ids.size !== records.length) {
    return Promise.reject(new Error('NOVA task store contains duplicate task IDs'));
  }
  const operation = writeQueue.then(() => writeSnapshot(records));
  writeQueue = operation.catch(() => {});
  return operation;
}

/**
 * Persist only task lifecycle metadata. Prompts, memories, model output, tool
 * results, error details, and progress message text are deliberately excluded.
 * A process restart cannot resume an in-flight model/tool call; active tasks
 * and completed tasks whose result was intentionally not persisted become
 * interrupted so the API never claims a result is available when it is not.
 */
export async function loadNOVAAgentTasks(now = Date.now()) {
  if (!Number.isFinite(now)) {
    throw new Error('NOVA task store restore time must be finite');
  }
  let raw;
  let handle;
  try {
    // O_NOFOLLOW closes the lstat/readFile race: a symlink swapped in after
    // a separate metadata check must never redirect the task-store read.
    handle = await fs.open(STORE_PATH, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new Error('NOVA task store is not a regular file');
    }
    if (info.size > MAX_STORE_BYTES) {
      throw new Error('NOVA task store exceeds its size limit');
    }
    raw = await handle.readFile();
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    if (error?.code === 'ELOOP') {
      throw new Error('NOVA task store is not a regular file');
    }
    throw error;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
  if (raw.byteLength > MAX_STORE_BYTES) {
    throw new Error('NOVA task store exceeds its size limit');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new Error('NOVA task store is corrupt; refusing to discard task metadata');
  }
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.tasks) ||
      parsed.tasks.length > MAX_TASKS || !parsed.tasks.every(isValidRecord)) {
    throw new Error('NOVA task store has an invalid schema');
  }
  // Task IDs are Map keys in the runtime. Duplicate IDs in a restored file
  // would silently overwrite an earlier task and make its history ambiguous.
  const taskIds = new Set(parsed.tasks.map(record => record.id));
  if (taskIds.size !== parsed.tasks.length) {
    throw new Error('NOVA task store contains duplicate task IDs');
  }

  return parsed.tasks.map(record => {
    const lostResult = record.status === 'completed';
    const interrupted = ACTIVE.has(record.status) || lostResult;
    const status = interrupted ? 'interrupted' : record.status;
    // Wall clocks can move backwards (or persisted data may come from a
    // machine with a different clock). Never restore an update before the
    // task's last known timestamp.
    const updatedAt = interrupted ? Math.max(now, record.updatedAt) : record.updatedAt;
    const progress = record.progress.map(item => ({
      stage: item.stage,
      message: 'Task lifecycle metadata restored.',
      time: item.time
    }));
    if (interrupted) {
      progress.push({
        stage: 'interrupted',
        message: lostResult
          ? 'The server restarted. Task output was not retained for privacy; run the task again.'
          : 'The server restarted before this task finished. Run the task again.',
        time: updatedAt
      });
    }
    return {
      id: record.id,
      status,
      createdAt: record.createdAt,
      updatedAt,
      progress: progress.slice(-20),
      result: null,
      error: status === 'failed' ? 'NOVA could not complete this task.' : null,
      controller: null
    };
  });
}
