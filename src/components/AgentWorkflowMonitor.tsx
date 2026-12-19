import React from 'react'
type Props = { steps: string[]; busy: boolean; responding: boolean }
const stages = [
  { id: 'input', label: 'INPUT', hint: 'Request received' },
  { id: 'reason', label: 'REASONING', hint: 'Understanding and planning' },
  { id: 'tools', label: 'TOOLS', hint: 'Research and local tools' },
  { id: 'action', label: 'ACTION', hint: 'Device action / approval' },
  { id: 'reply', label: 'REPLY', hint: 'Preparing response' },
]
function stageFor(message: string): number {
  const value = message.toLowerCase()
  if (/waiting for the user to confirm|running:/.test(value)) return 3
  if (/searching|reading |looking up|running [a-z_ ]+\.\.\.|processing |converting |merging |splitting |generating a qr|recording the nova voice/.test(value)) return 2
  if (/done\.?$/.test(value)) return 4
  return 1
}
/** Displays a visual projection of progress events from the existing agent; it is not a second task runner. */
export default function AgentWorkflowMonitor({ steps, busy, responding }: Props) {
  const latest = steps[steps.length - 1] || ''
  const failed = /failed|error|could not complete/i.test(latest)
  const finished = !busy && !failed
  const current = responding ? 4 : Math.max(0, stageFor(latest))
  const stateFor = (index: number) => {
    if (failed && index === current) return 'failed'
    if (finished || index < current) return 'done'
    if (index === current) return /waiting for the user to confirm/i.test(latest) ? 'waiting' : 'active'
    return 'idle'
  }
  return <section className="nova-workflow" aria-label="NOVA live workflow">
    <div className="nova-workflow-heading"><strong>NOVA // LIVE WORKFLOW</strong><span>{failed ? 'NEEDS ATTENTION' : finished ? 'COMPLETED' : 'RUNNING'}</span></div>
    <div className="nova-workflow-track">
      {stages.map((stage,index) => <React.Fragment key={stage.id}>
        <div className={`nova-workflow-node ${stateFor(index)}`}>
          <span className="nova-workflow-dot" aria-hidden="true">{stateFor(index)==='done'?'✓':stateFor(index)==='failed'?'!':index+1}</span>
          <strong>{stage.label}</strong><small>{stage.hint}</small>
        </div>
        {index<stages.length-1 && <span className={`nova-workflow-link ${index<current||finished?'done':''}`} aria-hidden="true"/>}
      </React.Fragment>)}
    </div>
    <p className="nova-workflow-current">{latest || 'Waiting for task activity…'}</p>
    <p className="nova-workflow-note">Live view of reported task events. It does not imply that unimplemented subagents or integrations are running.</p>
  </section>
}
