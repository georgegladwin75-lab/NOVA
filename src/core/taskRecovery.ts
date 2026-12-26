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
  } catch {
    // Best-effort cleanup only.
  }
}
