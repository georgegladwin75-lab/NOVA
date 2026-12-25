export type LocalDraftHistoryEvent = {
  id: string
  kind: 'email' | 'sms' | 'whatsapp'
  status: 'started' | 'sent' | 'handoff_ready' | 'failed' | 'interrupted' | 'cancelled'
  at: number
  attachmentCount: number
}

const STORAGE_KEY = 'nova-draft-history-v1'
const MAX_EVENTS = 500
const MAX_BYTES = 256 * 1024
let memoryEvents: LocalDraftHistoryEvent[] = []

function validEvent(value: unknown): value is LocalDraftHistoryEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as Record<string, unknown>
  return typeof event.id === 'string' && event.id.length > 0 && event.id.length <= 120 &&
    ['email', 'sms', 'whatsapp'].includes(String(event.kind)) &&
    ['started', 'sent', 'handoff_ready', 'failed', 'interrupted', 'cancelled'].includes(String(event.status)) &&
    Number.isSafeInteger(event.at) && Number(event.at) >= 0 &&
    Number.isInteger(event.attachmentCount) && Number(event.attachmentCount) >= 0 && Number(event.attachmentCount) <= 5
}

function readEvents(): LocalDraftHistoryEvent[] {
  if (typeof localStorage === 'undefined') return [...memoryEvents]
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw || raw.length > MAX_BYTES) return []
    const store: unknown = JSON.parse(raw)
    if (!store || typeof store !== 'object') return []
    const value = store as { version?: unknown; events?: unknown }
    if (value.version !== 1 || !Array.isArray(value.events)) return []
    return value.events.filter(validEvent).slice(-MAX_EVENTS)
  } catch {
    return []
  }
}

function writeEvents(events: LocalDraftHistoryEvent[]): void {
  memoryEvents = events.slice(-MAX_EVENTS)
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, events: memoryEvents }))
  } catch {
    // History is best-effort and must never block a draft or its user-controlled handoff.
  }
}

/** Store outcome metadata only. Never store recipients, subjects, bodies or attachment paths. */
export function recordLocalDraftHistory(event: LocalDraftHistoryEvent): void {
  if (!validEvent(event)) throw new Error('Invalid local draft history event')
  const events = readEvents()
  events.push({
    id: event.id,
    kind: event.kind,
    status: event.status,
    at: event.at,
    attachmentCount: event.attachmentCount,
  })
  writeEvents(events)
}

export function listLocalDraftHistory({ limit = 100 }: { limit?: number } = {}): LocalDraftHistoryEvent[] {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('History limit must be between 1 and 200')
  }
  return readEvents().slice(-limit).reverse()
}
