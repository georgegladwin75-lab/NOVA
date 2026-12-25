import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../services/api';

type Event = {
  id: string;
  kind: string;
  summary: string;
  status: 'approved' | 'started' | 'completed' | 'failed' | 'handoff_ready';
  createdAt: number;
  updatedAt: number;
  failureReason?: string;
};

const statusLabel: Record<Event['status'], string> = {
  approved: 'Approved',
  started: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
  handoff_ready: 'Waiting for your confirmation',
};

export default function PhoneActionHistoryPanel() {
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch('/api/phone-actions/history', { method: 'GET', cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not load phone action history.');
      setEvents(Array.isArray(payload.events) ? payload.events : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load phone action history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <section className="activity-panel" aria-label="Phone action history">
      <p>Actions NOVA was authorized to perform on this device. Calls and calendar entries may still require your final tap.</p>
      <button type="button" onClick={() => void refresh()} disabled={loading}>Refresh history</button>
      {loading && <p>Loading history…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && events.length === 0 && <p>No phone actions recorded yet.</p>}
      {events.map(event => (
        <article className="activity-item" key={event.id}>
          <strong>{event.summary || event.kind}</strong>
          <p>{statusLabel[event.status] || event.status.replaceAll('_', ' ')}</p>
          {event.status === 'failed' && event.failureReason && <p role="alert">Reason: {event.failureReason}</p>}
          <small>{new Date(event.createdAt).toLocaleString()} · {event.kind.replaceAll('_', ' ')}</small>
        </article>
      ))}
    </section>
  );
}
