export type SentinelEvent = {
  id: string
  time: string
  kind: 'runtime-error' | 'unhandled-rejection' | 'app-diagnostic'
  message: string
}

const STORAGE_KEY = 'nova-sentinel-events'
const MAX_EVENTS = 100

function safeMessage(value: unknown): string {
  let message = value instanceof Error ? value.message : String(value ?? 'Unknown error')
  message = message
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[URL]')
    .replace(/Bearer\s+[^\s]+/gi, 'Bearer [REDACTED]')
    .replace(/(token|api[_-]?key|password|secret)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
  return message.slice(0, 280) || 'Unspecified runtime error'
}

export function getSentinelEvents(): SentinelEvent[] {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    if (!Array.isArray(value)) return []
    return value.filter((item): item is SentinelEvent =>
      !!item &&
      typeof item.id === 'string' &&
      typeof item.time === 'string' &&
      typeof item.message === 'string' &&
      ['runtime-error', 'unhandled-rejection', 'app-diagnostic'].includes(item.kind)
    ).slice(-MAX_EVENTS)
  } catch {
    return []
  }
}

export function recordSentinelEvent(kind: SentinelEvent['kind'], value: unknown): void {
  try {
    const events = getSentinelEvents()
    events.push({
      id: `sentinel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      time: new Date().toISOString(),
      kind,
      message: safeMessage(value),
    })
    localStorage.setItem(STORAGE_KEY, JSON.stringify(events.slice(-MAX_EVENTS)))
  } catch {
    // Diagnostics must never interrupt the app if storage is unavailable.
  }
}

export function clearSentinelEvents(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore unavailable storage.
  }
}

export function installSentinelRuntimeMonitor(): void {
  if (typeof window === 'undefined') return
  window.addEventListener('error', event => {
    recordSentinelEvent('runtime-error', event.message || 'Window runtime error')
  })
  window.addEventListener('unhandledrejection', event => {
    recordSentinelEvent('unhandled-rejection', event.reason)
  })
  window.addEventListener('pagehide', event => {
    recordSentinelEvent('app-diagnostic', `WebView pagehide; persisted=${event.persisted}`)
  })
  window.addEventListener('pageshow', event => {
    recordSentinelEvent('app-diagnostic', `WebView pageshow; persisted=${event.persisted}`)
  })
  document.addEventListener('visibilitychange', () => {
    recordSentinelEvent('app-diagnostic', `Document visibility: ${document.visibilityState}`)
  })
}
