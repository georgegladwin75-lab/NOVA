import { useState } from 'react'
import { getChatTask, type ChatTask } from '../core/inAppAgent'
import { listTaskCheckpoints, type PersistedTaskCheckpoint } from '../core/taskRecovery'

/** Visible, user-initiated review of tasks interrupted by an app restart. */
export default function InterruptedTasksPanel() {
  const [pending, setPending] = useState<PersistedTaskCheckpoint[]>(() => listTaskCheckpoints())
  const [reviewed, setReviewed] = useState<ChatTask | null>(null)

  if (!pending.length && !reviewed) return null

  function review(id: string) {
    const task = getChatTask(id)
    if (!task) return
    setReviewed(task)
    setPending(current => current.filter(item => item.id !== id))
  }

  return (
    <section className="nova-knowledge-shell" aria-label="Interrupted tasks" style={{ margin: '12px 0' }}>
      <div className="chat-heading">
        <div>
          <h3>Interrupted tasks</h3>
          <p>Work stopped when NOVA closed. Review before starting it again.</p>
        </div>
      </div>
      {pending.map((item, index) => (
        <div key={item.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0' }}>
          <span>Interrupted task {pending.length - index}</span>
          <button type="button" onClick={() => review(item.id)}>Review</button>
        </div>
      ))}
      {reviewed && (
        <div role="status" aria-live="polite" style={{ padding: '10px 0' }}>
          <strong>Task interrupted — not restarted</strong>
          {reviewed.progress.map((step, index) => <p key={index}>{step.message}</p>)}
          <button type="button" onClick={() => setReviewed(null)}>Close review</button>
        </div>
      )}
    </section>
  )
}
