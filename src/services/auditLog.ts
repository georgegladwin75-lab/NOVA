// Lightweight on-device audit trail for NOVA actions.

export type AuditEvent = {
  id: string
  at: number
  kind: string
  summary: string
}

const KEY = 'nova-audit'
const MAX = 200

export function loadAudit(): AuditEvent[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

export function logEvent(kind: string, summary: string): AuditEvent {
  const event: AuditEvent = {
    id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    kind,
    summary: summary.slice(0, 500),
  }
  const events = loadAudit()
  events.push(event)
  localStorage.setItem(KEY, JSON.stringify(events.slice(-MAX)))
  return event
}

export function recentEvents(limit = 20): AuditEvent[] {
  return loadAudit().slice(-limit).reverse()
}

export function clearAudit(): void {
  localStorage.removeItem(KEY)
}