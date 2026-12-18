import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '../services/api'

type DraftHistoryEvent = {
  id: string
  kind: 'email' | 'sms' | 'whatsapp'
  status: 'started' | 'sent' | 'handoff_ready' | 'failed' | 'interrupted' | 'cancelled'
  at: number
  attachmentCount: number
}
type PhoneHistoryEvent = {
  id: string
  kind: 'alarm' | 'timer' | 'calendar_event' | 'open_app' | 'call'
  status: 'approved' | 'started' | 'completed' | 'failed' | 'handoff_ready' | 'interrupted'
  at: number
}

export default function DraftHistoryPanel() {
  const [events, setEvents] = useState<DraftHistoryEvent[]>([])
  const [phoneEvents, setPhoneEvents] = useState<PhoneHistoryEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    setMessage('')
    try {
      const [draftResponse, phoneResponse] = await Promise.all([
        apiFetch('/api/drafts/history?limit=100', { method: 'GET', cache: 'no-store' }, 15000),
        apiFetch('/api/phone-actions/history?limit=100', { method: 'GET', cache: 'no-store' }, 15000),
      ])
      const [draftPayload, phonePayload] = await Promise.all([
        draftResponse.json().catch(() => ({})),
        phoneResponse.json().catch(() => ({})),
      ])
      if (!draftResponse.ok) throw new Error(draftPayload.error || 'Could not load outbound action history.')
      if (!phoneResponse.ok) throw new Error(phonePayload.error || 'Could not load phone-action history.')
      setEvents(Array.isArray(draftPayload.events) ? draftPayload.events : [])
      setPhoneEvents(Array.isArray(phonePayload.events) ? phonePayload.events : [])
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load action history.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const timeline = [
    ...events.map(event => ({ ...event, category: 'message' as const })),
    ...phoneEvents.map(event => ({ ...event, category: 'phone' as const })),
  ].sort((a, b) => b.at - a.at)

  return (
    <section className="activity-panel nova-draft-history" aria-label="Outbound action history">
      <div className="chat-heading">
        <h3>Action history</h3>
        <button type="button" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <p>This log stores outcome metadata only. It excludes message contents, recipients, phone numbers, event details and attachment paths.</p>
      {message && <p role="status">{message}</p>}
      {!loading && !message && timeline.length === 0 && <p>No recorded actions yet.</p>}
      {timeline.map(event => {
        const status = event.category === 'message'
          ? ({ started: 'STARTED', sent: 'SENT', handoff_ready: 'HANDOFF READY · NOT SENT', failed: 'FAILED', interrupted: 'OUTCOME UNKNOWN', cancelled: 'CANCELLED' } as const)[event.status]
          : ({ approved: 'APPROVED', started: 'STARTED', completed: 'COMPLETED', failed: 'FAILED', handoff_ready: 'HANDOFF READY', interrupted: 'OUTCOME UNKNOWN · NOT RETRIED' } as const)[event.status]
        return (
          <article className="activity-item" key={`${event.category}-${event.id}-${event.status}-${event.at}`}>
            <strong>{status} · {event.kind.replace('_', ' ').toUpperCase()}</strong>
            <p>{new Date(event.at).toLocaleString()}{event.category === 'message' ? ` · ${event.attachmentCount} attachment(s)` : ''}</p>
            <small>{event.category === 'message' ? 'Draft' : 'Phone action'} reference: {event.id}</small>
          </article>
        )
      })}
    </section>
  )
}
