import { useEffect, useState } from 'react'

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

export function ClaimReviewPanel({ claims = [] }: ReviewPanelProps) {
  const [items, setItems] = useState(claims)

  useEffect(() => setItems(claims), [claims])

  if (!items.length) return null

  return (
    <section className="activity-panel nova-claim-review" aria-label="Evidence review">
      <div className="chat-heading"><h3>Research claims ({items.length})</h3></div>
      <p>
        These are machine-extracted claims, not verified facts. Review-journal
        saving, correction and revocation are not yet supported in the phone-only build.
      </p>
      {items.map((item, index) => (
        <article className="activity-item" key={index}>
          <strong>{item.status.replaceAll('-', ' ')}</strong>
          <p>{item.claim}</p>
          <small>
            {item.candidateSources.length} candidate source(s) ·
            {' '}{item.reviewedSupportCount || 0} recorded support /
            {' '}{item.reviewedContradictionCount || 0} recorded contradiction
          </small>
          {item.warning && <p>{item.warning}</p>}
          {item.candidateSources.map(source => (
            <p key={source}>
              <a href={source} target="_blank" rel="noreferrer">{source}</a>
            </p>
          ))}
          <p><em>Verification status: unverified until independently checked.</em></p>
        </article>
      ))}
    </section>
  )
}

export function ReviewedKnowledgePanel() {
  return (
    <section className="activity-panel nova-claim-review" aria-label="Reviewed knowledge">
      <div className="chat-heading"><h3>Reviewed knowledge journal</h3></div>
      <p>
        The persistent review journal is not available in the phone-only build.
        NOVA will not claim that evidence reviews, corrections or revocations have
        been saved. Research claims remain visibly unverified.
      </p>
    </section>
  )
}
