import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '../services/api'

type DraftHistoryEvent = {
  id: string
  kind: 'email' | 'sms' | 'whatsapp'
  status: 'started' | 'sent' | 'handoff_ready' | 'failed' | 'interrupted'
  at: number
  attachmentCount: number
}

export default function DraftHistoryPanel() {
  const [events, setEvents] = useState<DraftHistoryEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    setMessage('')
    try {
      const response = await apiFetch('/api/drafts/history?limit=100', {
        method: 'GET',
        cache: 'no-store'
      }, 15000)
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Could not load outbound action history.')
      setEvents(Array.isArray(payload.events) ? payload.events : [])
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load outbound action history.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  return (
    <section className="activity-panel nova-draft-history" aria-label="Outbound action history">
      <div className="chat-heading">
        <h3>Outbound action history</h3>
        <button type="button" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <p>This log stores outcome metadata only. It does not show or retain recipients, message subjects, message bodies or attachment paths.</p>
      {message && <p role="status">{message}</p>}
      {!loading && !message && events.length === 0 && <p>No recorded outbound actions yet.</p>}
      {events.map(event => (
        <article className="activity-item" key={event.id}>
          <strong>{({ started: 'STARTED', sent: 'SENT', handoff_ready: 'HANDOFF READY · NOT SENT', failed: 'FAILED', interrupted: 'OUTCOME UNKNOWN' } as const)[event.status]} · {event.kind.toUpperCase()}</strong>
          <p>{new Date(event.at).toLocaleString()} · {event.attachmentCount} attachment(s)</p>
          <small>Draft reference: {event.id}</small>
        </article>
      ))}
    </section>
  )
}
