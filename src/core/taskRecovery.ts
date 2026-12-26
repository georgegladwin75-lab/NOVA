/**
 * Conservative retry policy for transient failures in read-only local tools.
 * Side-effectful tools are intentionally excluded: a retry could duplicate work.
 */
const RETRYABLE_READ_ONLY_TOOLS = new Set(['web_search', 'fetch_url', 'get_weather'])

export function shouldRetryLocalTool(
  name: string,
  output: string,
  attempt: number,
): boolean {
  if (attempt >= 1 || !RETRYABLE_READ_ONLY_TOOLS.has(name)) return false
  const value = String(output || '').trim()
  if (!value) return false
  return /(?:HTTP\s*)(?:408|425|429|500|502|503|504)\b|\b(?:fetch failed|network request failed|network error|temporarily unavailable|timed out|timeout)\b/i.test(value)
}

export function retryProgressMessage(name: string): string {
  return `Temporary network failure in ${name.replace(/_/g, ' ')}. Retrying once; completed steps will not be repeated.`
}

export type PersistedTaskCheckpoint = {
  id: string
  createdAt: number
  updatedAt: number
  progressCount: number
}

const TASK_CHECKPOINT_KEY = 'nova.task-checkpoints.v1'
const TASK_CHECKPOINT_TTL_MS = 30 * 60 * 1000
const TASK_CHECKPOINT_LIMIT = 50

type CheckpointStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function validCheckpoint(value: unknown): value is PersistedTaskCheckpoint {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && /^app-[a-z0-9-]{8,100}$/i.test(item.id)
    && Number.isSafeInteger(item.createdAt) && Number.isSafeInteger(item.updatedAt)
    && Number.isSafeInteger(item.progressCount) && (item.progressCount as number) >= 0
}

function readCheckpoints(storage: CheckpointStorage, now: number): PersistedTaskCheckpoint[] {
  try {
    const raw = storage.getItem(TASK_CHECKPOINT_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(validCheckpoint)
      .filter(item => item.updatedAt <= now && now - item.updatedAt <= TASK_CHECKPOINT_TTL_MS)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, TASK_CHECKPOINT_LIMIT)
  } catch {
    return []
  }
}

/** Persist only opaque task IDs and timestamps; never content, keys, files or tool arguments. */
export function saveTaskCheckpoint(
  checkpoint: PersistedTaskCheckpoint,
  storage?: CheckpointStorage,
): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
  if (!target || !validCheckpoint(checkpoint)) return
  try {
    const now = Date.now()
    const items = readCheckpoints(target, now).filter(item => item.id !== checkpoint.id)
    items.unshift(checkpoint)
    target.setItem(TASK_CHECKPOINT_KEY, JSON.stringify(items.slice(0, TASK_CHECKPOINT_LIMIT)))
  } catch {
    // Storage can be unavailable or full; task execution must continue in memory.
  }
}

/** Lists unexpired opaque checkpoints so the UI can discover interrupted tasks after restart. */
export function listTaskCheckpoints(
  storage?: CheckpointStorage,
  now = Date.now(),
): PersistedTaskCheckpoint[] {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
  if (!target) return []
  return readCheckpoints(target, now)
}

/** Returns a minimal interrupted record. Active work is never resumed automatically. */
export function restoreTaskCheckpoint(
  id: string,
  storage?: CheckpointStorage,
  now = Date.now(),
): PersistedTaskCheckpoint | null {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
  if (!target) return null
  return readCheckpoints(target, now).find(item => item.id === id) ?? null
}

export function clearTaskCheckpoint(id: string, storage?: CheckpointStorage): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
  if (!target) return
  try {
    const items = readCheckpoints(target, Date.now()).filter(item => item.id !== id)
    if (items.length) target.setItem(TASK_CHECKPOINT_KEY, JSON.stringify(items))
    else target.removeItem(TASK_CHECKPOINT_KEY)
    target.removeItem(TASK_RECEIPT_PREFIX + id)
  } catch {
    // Best-effort cleanup only.
  }
}

export type TaskStepReceipt = {
  taskId: string
  sequence: number
  tool: string
  outcome: 'started' | 'completed' | 'failed'
  recordedAt: number
}

const TASK_RECEIPT_PREFIX = 'nova.task-receipts.v1.'
const TASK_RECEIPT_LIMIT = 40
const SAFE_TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/

function validReceipt(value: unknown, taskId: string): value is TaskStepReceipt {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return item.taskId === taskId && Number.isSafeInteger(item.sequence) && (item.sequence as number) > 0
    && typeof item.tool === 'string' && SAFE_TOOL_NAME.test(item.tool)
    && (item.outcome === 'started' || item.outcome === 'completed' || item.outcome === 'failed')
    && Number.isSafeInteger(item.recordedAt)
}

export function recordTaskStepReceipt(
  receipt: TaskStepReceipt,
  storage?: CheckpointStorage,
): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
  if (!target || !validReceipt(receipt, receipt.taskId)) return
  try {
    const key = TASK_RECEIPT_PREFIX + receipt.taskId
    const current = readTaskStepReceipts(receipt.taskId, target, Date.now())
    // A sequence is a one-time receipt slot. Never replace an existing outcome
    // with a later retry or conflicting report.
    const existingIndex = current.findIndex(item => item.sequence === receipt.sequence)
    if (existingIndex >= 0) {
      const existing = current[existingIndex]
      if (existing.outcome !== 'started' || (receipt.outcome !== 'completed' && receipt.outcome !== 'failed')) return
      current[existingIndex] = receipt
    } else {
      current.push(receipt)
    }
    current.sort((a, b) => a.sequence - b.sequence)
    target.setItem(key, JSON.stringify(current.slice(-TASK_RECEIPT_LIMIT)))
  } catch {
    // Receipt persistence is best-effort; it must not interrupt task execution.
  }
}

export function readTaskStepReceipts(
  taskId: string,
  storage?: CheckpointStorage,
  now = Date.now(),
): TaskStepReceipt[] {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
  if (!target || !/^app-[a-z0-9-]{8,100}$/i.test(taskId)) return []
  try {
    const raw = target.getItem(TASK_RECEIPT_PREFIX + taskId)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(item => validReceipt(item, taskId))
      .filter(item => item.recordedAt <= now && now - item.recordedAt <= TASK_CHECKPOINT_TTL_MS)
      .slice(-TASK_RECEIPT_LIMIT)
  } catch {
    return []
  }
}
