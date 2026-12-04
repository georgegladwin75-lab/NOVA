import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '../services/api'

export type ClaimReview = {
  claim: string
  status: string
  candidateSources: string[]
  reviewedSupportCount?: number
  reviewedContradictionCount?: number
  warning?: string
}

type ReviewPanelProps = {
  taskId?: string
  claims?: ClaimReview[]
}

type ReviewDraft = { source: string; verdict: 'supports' | 'contradicts'; rationale: string }
type SavedReview = {
  reviewId: string
  claim: string
  source: string
  verdict: 'supports' | 'contradicts'
  rationale: string
  reviewedBy: string
  reviewedAt: string
  revoked?: boolean
  superseded?: boolean
}

const emptyDraft: ReviewDraft = { source: '', verdict: 'supports', rationale: '' }

export function ClaimReviewPanel({ taskId, claims = [] }: ReviewPanelProps) {
  const [drafts, setDrafts] = useState<Record<number, ReviewDraft>>({})
  const [busyIndex, setBusyIndex] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const [items, setItems] = useState(claims)

  useEffect(() => setItems(claims), [claims])

  const updateDraft = (index: number, patch: Partial<ReviewDraft>) => {
    setDrafts(current => ({
      ...current,
      [index]: { ...(current[index] || { ...emptyDraft, source: items[index]?.candidateSources?.[0] || '' }), ...patch }
    }))
  }

  async function submitReview(index: number) {
    if (!taskId) return
    const draft = drafts[index] || { ...emptyDraft, source: items[index]?.candidateSources?.[0] || '' }
    if (!draft.source || draft.rationale.trim().length < 15) {
      setMessage('Choose a recorded source and write a rationale of at least 15 characters.')
      return
    }
    setBusyIndex(index)
    setMessage('')
    try {
      const response = await apiFetch(`/api/agent/tasks/${encodeURIComponent(taskId)}/claims/${index}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft)
      }, 20000)
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Could not save the evidence review.')
      setItems(current => current.map((item, itemIndex) => itemIndex === index ? payload.claim : item))
      setMessage('Review saved to NOVA’s protected review journal.')
      setDrafts(current => ({ ...current, [index]: { ...emptyDraft, source: items[index]?.candidateSources?.[0] || '' } }))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Review failed.')
    } finally {
      setBusyIndex(null)
    }
  }

  if (!items.length) return null

  return (
    <section className="activity-panel nova-claim-review" aria-label="Evidence review">
      <div className="chat-heading"><h3>Evidence review ({items.length})</h3></div>
      <p>Machine-extracted claims are unverified until a master reviewer assesses a recorded source. A review label is not proof of truth.</p>
      {items.map((item, index) => {
        const draft = drafts[index] || { ...emptyDraft, source: item.candidateSources?.[0] || '' }
        return (
          <article className="activity-item" key={index}>
            <strong>{item.status.replaceAll('-', ' ')}</strong>
            <p>{item.claim}</p>
            <small>{item.candidateSources.length} recorded source(s) · {item.reviewedSupportCount || 0} support / {item.reviewedContradictionCount || 0} contradict</small>
            {item.candidateSources.map(source => (
              <p key={source}><a href={source} target="_blank" rel="noreferrer">{source}</a></p>
            ))}
            {taskId ? (
              <>
                <label>Source to review</label>
                <select value={draft.source} onChange={event => updateDraft(index, { source: event.target.value })}>
                  {item.candidateSources.map(source => <option key={source} value={source}>{source}</option>)}
                </select>
                <label>Assessment</label>
                <select value={draft.verdict} onChange={event => updateDraft(index, { verdict: event.target.value as ReviewDraft['verdict'] })}>
                  <option value="supports">Supports this claim</option>
                  <option value="contradicts">Contradicts this claim</option>
                </select>
                <label>Reason for your assessment (15–800 characters)</label>
                <textarea rows={3} maxLength={800} value={draft.rationale} onChange={event => updateDraft(index, { rationale: event.target.value })} />
                <button type="button" onClick={() => void submitReview(index)} disabled={busyIndex !== null || draft.rationale.trim().length < 15}>
                  {busyIndex === index ? 'Saving review…' : 'Save reviewed assessment'}
                </button>
              </>
            ) : <p>This task has no active review session. Run the research task again to review its sources.</p>}
          </article>
        )
      })}
      {message && <p role="status">{message}</p>}
    </section>
  )
}

export function ReviewedKnowledgePanel() {
  const [reviews, setReviews] = useState<SavedReview[]>([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [correctionVerdict, setCorrectionVerdict] = useState<'supports' | 'contradicts'>('supports')
  const [correctionRationale, setCorrectionRationale] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const response = await apiFetch(showHistory ? '/api/knowledge/reviews/history' : '/api/knowledge/reviews', { method: 'GET', cache: 'no-store' }, 15000)
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Could not load reviewed knowledge.')
      setReviews(Array.isArray(payload.reviews) ? payload.reviews : [])
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load reviewed knowledge.')
    } finally {
      setLoading(false)
    }
  }, [showHistory])

  useEffect(() => { void refresh() }, [refresh])

  async function correct(review: SavedReview) {
    if (correctionRationale.trim().length < 15) {
      setMessage('Write a correction rationale of at least 15 characters.')
      return
    }
    setMessage('')
    try {
      const response = await apiFetch(`/api/knowledge/reviews/${encodeURIComponent(review.reviewId)}/correct`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: correctionVerdict, rationale: correctionRationale })
      }, 15000)
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Could not correct this assessment.')
      setEditingId(null)
      setCorrectionRationale('')
      setMessage('Correction saved as a new journal event. The previous assessment remains in history but is no longer reused.')
      await refresh()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Correction failed.')
    }
  }

  async function revoke(reviewId: string) {
    if (!window.confirm('Revoke this review? NOVA will stop reusing it. The revocation will remain in the audit history.')) return
    setMessage('')
    try {
      const response = await apiFetch(`/api/knowledge/reviews/${encodeURIComponent(reviewId)}`, { method: 'DELETE' }, 15000)
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Could not revoke this review.')
      setReviews(current => current.filter(review => review.reviewId !== reviewId))
      setMessage('Review revoked. NOVA will no longer reuse it.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Revocation failed.')
    }
  }

  return (
    <section className="activity-panel nova-claim-review" role="dialog" aria-label="Reviewed knowledge">
      <div className="chat-heading">
        <h3>{showHistory ? 'Review history' : 'Reviewed knowledge'} ({reviews.length})</h3>
        <button type="button" onClick={() => setShowHistory(value => !value)}>{showHistory ? 'Show active only' : 'Show history'}</button>
        <button type="button" onClick={() => void refresh()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      <p>Only master-reviewed claim/source assessments appear here. These records are local server data, not model training data.</p>
      {reviews.length === 0 && !loading && <p>{showHistory ? 'No review history yet.' : 'No active reviewed evidence yet.'}</p>}
      {reviews.map(review => (
        <article className="activity-item" key={review.reviewId}>
          <strong>{review.verdict === 'supports' ? 'Supports' : 'Contradicts'}{review.superseded ? ' · Superseded' : review.revoked ? ' · Revoked' : ''}</strong>
          <p>{review.claim}</p>
          <p><a href={review.source} target="_blank" rel="noreferrer">{review.source}</a></p>
          <p>{review.rationale}</p>
          <small>Reviewed by {review.reviewedBy} · {new Date(review.reviewedAt).toLocaleString()}</small>
          {!review.revoked && !review.superseded && (editingId === review.reviewId ? (
            <div className="nova-review-correction">
              <label>Corrected assessment</label>
              <select value={correctionVerdict} onChange={event => setCorrectionVerdict(event.target.value as 'supports' | 'contradicts')}>
                <option value="supports">Supports this claim</option>
                <option value="contradicts">Contradicts this claim</option>
              </select>
              <label>Why is the previous assessment being corrected? (15–800 characters)</label>
              <textarea rows={3} maxLength={800} value={correctionRationale} onChange={event => setCorrectionRationale(event.target.value)} />
              <button type="button" onClick={() => void correct(review)} disabled={correctionRationale.trim().length < 15}>Save correction</button>
              <button type="button" onClick={() => setEditingId(null)}>Cancel</button>
            </div>
          ) : (
            <button type="button" onClick={() => { setEditingId(review.reviewId); setCorrectionVerdict(review.verdict); setCorrectionRationale('') }}>Correct assessment</button>
          ))}
          {(!review.revoked && !review.superseded) && <button type="button" onClick={() => void revoke(review.reviewId)}>Revoke review</button>}
        </article>
      ))}
      {message && <p role="status">{message}</p>}
    </section>
  )
}
