import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './paths.js';

const STORE_PATH = path.join(DATA_DIR, 'nova-agent-tasks.json');
const MAX_STORE_BYTES = 64 * 1024;
const MAX_TASKS = 50;
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'expired']);
const ACTIVE = new Set(['queued', 'running', 'cancelling']);
let writeQueue = Promise.resolve();

function isValidRecord(record) {
  return Boolean(
    record && typeof record === 'object' && !Array.isArray(record) &&
    typeof record.id === 'string' && record.id.length > 0 && record.id.length <= 80 &&
    (ACTIVE.has(record.status) || TERMINAL.has(record.status)) &&
    Number.isFinite(record.createdAt) && Number.isFinite(record.updatedAt) &&
    Array.isArray(record.progress) && record.progress.length <= 20 &&
    record.progress.every(item =>
      item && typeof item.stage === 'string' && item.stage.length <= 40 &&
      Number.isFinite(item.time)
    )
  );
}

function toStoredRecord(task) {
  return {
    id: String(task.id).slice(0, 80),
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    progress: (Array.isArray(task.progress) ? task.progress : [])
      .slice(-20)
      .map(item => ({
        stage: String(item?.stage || 'working').slice(0, 40),
        time: Number.isFinite(item?.time) ? item.time : Date.now()
      }))
  };
}

async function writeSnapshot(records) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const payload = JSON.stringify({ version: 1, tasks: records.slice(-MAX_TASKS) });
  if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) {
    throw new Error('NOVA task store exceeds its size limit');
  }
  const tempPath = `${STORE_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempPath, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fs.rename(tempPath, STORE_PATH);
    await fs.chmod(STORE_PATH, 0o600);
  } finally {
    await fs.rm(tempPath, { force: true }).catch(() => {});
  }
}

export function persistNOVAAgentTasks(tasks) {
  const records = Array.from(tasks || [], toStoredRecord).slice(-MAX_TASKS);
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
  let raw;
  try {
    raw = await fs.readFile(STORE_PATH);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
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

  return parsed.tasks.map(record => {
    const lostResult = record.status === 'completed';
    const interrupted = ACTIVE.has(record.status) || lostResult;
    const status = interrupted ? 'interrupted' : record.status;
    const updatedAt = interrupted ? now : record.updatedAt;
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
        time: now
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
