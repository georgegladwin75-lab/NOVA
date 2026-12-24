import { useCallback, useEffect, useState } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'
import {
  clearSentinelEvents,
  getSentinelEvents,
  type SentinelEvent,
} from '../core/sentinel'

type NativeWebViewDiagnostics = {
  getEvents(): Promise<{ events: SentinelEvent[] }>
  clear(): Promise<void>
}

const NativeDiagnostics = registerPlugin<NativeWebViewDiagnostics>('NovaWebViewDiagnostics')

export default function SentinelPanel() {
  const [open, setOpen] = useState(false)
  const [events, setEvents] = useState<SentinelEvent[]>([])
  const [notice, setNotice] = useState('')
  const [nativeStatus, setNativeStatus] = useState<'not-applicable' | 'available' | 'unavailable'>('not-applicable')

  const refresh = useCallback(async () => {
    const localEvents = getSentinelEvents()
    let nativeEvents: SentinelEvent[] = []
    if (Capacitor.isNativePlatform()) {
      try {
        const result = await NativeDiagnostics.getEvents()
        nativeEvents = Array.isArray(result.events) ? result.events : []
        setNativeStatus('available')
      } catch {
        // Make incomplete reports visible instead of silently implying native logs were read.
        setNativeStatus('unavailable')
      }
    }
    setEvents([...localEvents, ...nativeEvents]
      .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
      .slice(0, 100))
  }, [])

  useEffect(() => {
    if (!open) return
    refresh()
    const handle = window.setInterval(refresh, 5000)
    return () => window.clearInterval(handle)
  }, [open, refresh])

  function exportReport() {
    const report = {
      product: 'NOVA',
      exportedAt: new Date().toISOString(),
      eventCount: events.length,
      nativeDiagnostics: nativeStatus,
      events,
    }
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'nova-sentinel-diagnostics.json'
    anchor.click()
    URL.revokeObjectURL(url)
    setNotice('Sanitized diagnostic report exported.')
  }

  async function clearHistory() {
    if (!window.confirm('Clear all locally stored NOVA diagnostic events?')) return
    clearSentinelEvents()
    if (Capacitor.isNativePlatform()) {
      try { await NativeDiagnostics.clear() } catch { /* Keep UI usable if native storage is unavailable. */ }
    }
    await refresh()
    setNotice('Local diagnostic history cleared.')
  }

  return (
    <section className="activity-panel sentinel-panel">
      <button type="button" className="activity-button" onClick={() => setOpen(value => !value)}>
        {open ? 'Hide SENTINEL diagnostics' : 'NOVA SENTINEL diagnostics'}
      </button>
      {open && (
        <div>
          <p>Local runtime diagnostics. Events remain on this device unless you export them.</p>
          {Capacitor.isNativePlatform() && (
            <p role="status">Android diagnostics: {nativeStatus === 'available' ? 'connected' : nativeStatus === 'unavailable' ? 'unavailable — exported report may be incomplete' : 'checking'}.</p>
          )}
          <div className="activity-item">
            <strong>{events.length} recorded events</strong>
            <div>
              <button type="button" className="clear-chat" onClick={refresh}>Refresh</button>
              <button type="button" className="clear-chat" onClick={exportReport} disabled={!events.length}>Export JSON</button>
              <button type="button" className="clear-chat" onClick={clearHistory} disabled={!events.length}>Clear history</button>
            </div>
            {notice && <p role="status">{notice}</p>}
          </div>
          {events.length === 0 ? <p>No runtime errors recorded.</p> : events.slice(0, 50).map(event => (
            <article className="activity-item" key={event.id}>
              <strong>{event.kind.replace(/-/g, ' ')}</strong>
              <small>{new Date(event.time).toLocaleString()}</small>
              <p>{event.message}</p>
            </article>
          ))}
          <p><small>Repository-level AI repair is not available in the phone-only app. This panel records and exports local diagnostics only.</small></p>
        </div>
      )}
    </section>
  )
}
