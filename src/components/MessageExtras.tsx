import { apiUrl, apiFetch } from '../services/api'
import { useEffect, useState } from 'react'
import type { AgentAction, AgentCard, AgentDraft, AgentFile } from '../services/agentActions'

type Props = {
  cards?: AgentCard[]
  files?: AgentFile[]
  drafts?: AgentDraft[]
  actions?: AgentAction[]
  draftStatus: Record<string, string>
  actionStatus: Record<string, string>
  onSend: (draft: AgentDraft) => void
  onCancel: (draft: AgentDraft) => void
  onRunAction: (action: AgentAction) => void
  onCancelAction: (action: AgentAction) => void
}

const isImage = (name: string) => /\.(png|jpe?g|webp|gif|svg)$/i.test(name)
const isAudio = (name: string) => /\.(mp3|wav|ogg)$/i.test(name)

function FileView({ file }: { file: AgentFile }) {
  const [url, setUrl] = useState('')

  useEffect(() => {
    let active = true

    async function refresh() {
      try {
        const match = file.url.match(/^\/files\/([0-9a-f-]{36})\/([^/?#]+)/i)
        if (!match) throw new Error('Invalid file link')

        const id = match[1]
        const name = decodeURIComponent(match[2])

        const response = await apiFetch('/api/file-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, name })
        })

        if (!response.ok) throw new Error('Could not refresh file link')

        const data = await response.json()
        if (active && typeof data.url === 'string') {
          setUrl(apiUrl(data.url))
        }
      } catch {
        if (active) setUrl('')
      }
    }

    refresh()

    const renewalTimer = window.setInterval(refresh, 10 * 60 * 1000)

    return () => {
      active = false
      window.clearInterval(renewalTimer)
    }
  }, [file.url])

  return (
    <div className="agent-card">
      <h4>{file.name}</h4>
      {url && isImage(file.name) && <img src={url} alt={file.name} />}
      {url && isAudio(file.name) && <audio controls src={url} />}
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer">Open / download</a>
      ) : (
        <p className="agent-status">Preparing secure file link...</p>
      )}
    </div>
  )
}

function CardView({ card, index }: { card: AgentCard; index: number }) {
  const data = Array.isArray(card.data) ? card.data : [];
  const items = Array.isArray(card.items) ? card.items : [];
  const displayItems = card.title?.trim().toLowerCase() === 'research verification'
    ? [...new Map(items.map(x => [String(x).trim().toLowerCase(), x])).values()]
    : items;
  const links = Array.isArray(card.links) ? card.links : [];
  const max = Math.max(1, ...data.map(d => Number(d.value) || 0));

  return (
    <div className={`agent-card agent-${card.type}`} style={{ animationDelay: `${Math.min(index, 8) * 70}ms` }}>
      <h4>{card.title}</h4>
      {card.image && <img src={card.image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
      {card.type === 'chart' && data.length > 0 ? (
        <div className="agent-vbars">
          {data.map(d => (
            <div className="agent-vcol" key={d.label}>
              <div className="agent-vplot">
                <i style={{ height: `${Math.max(4, ((Number(d.value) || 0) / max) * 100)}%` }} />
              </div>
              <span className="agent-vval">{d.value}{card.unit ? ` ${card.unit}` : ''}</span>
              <span className="agent-vlab">{d.label}</span>
            </div>
          ))}
        </div>
      ) : card.type === 'stat' ? (
        <>
          <p className="agent-big">{card.body}</p>
          {items.length > 0 && <p>{items.join(' ')}</p>}
        </>
      ) : card.type === 'list' ? (
        <ul>{displayItems.map((item, i) => <li key={i}>{item}</li>)}</ul>
      ) : card.type === 'steps' ? (
        <ol>{items.map((item, i) => <li key={i}>{item}</li>)}</ol>
      ) : (
        <p>{card.body || items.join(' ')}</p>
      )}
      {links.map(link => (
        <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">{link.title}</a>
      ))}
      <span className="agent-meta">{`N-${String(index + 1).padStart(2, '0')} // ${card.type.toUpperCase()}`}</span>
    </div>
  )
}

function DraftView({ draft, status, onSend, onCancel }: {
  draft: AgentDraft
  status?: string
  onSend: (draft: AgentDraft) => void
  onCancel: (draft: AgentDraft) => void
}) {
  return (
    <div className="agent-card agent-draft">
      <h4>Draft {draft.kind} - NOT SENT</h4>
      <p className="agent-field"><span>To</span>{draft.to}</p>
      {draft.kind === 'email' && <p className="agent-field"><span>Subject</span>{draft.subject}</p>}
      {draft.attachments && draft.attachments.length > 0 && (
        <p className="agent-field"><span>Attached</span>{draft.attachments.join(', ')}</p>
      )}
      <p className="agent-field agent-body"><span>Message</span>{draft.body}</p>
      {status ? (
        <p className="agent-status">{status}</p>
      ) : (
        <div className="agent-row">
          <button type="button" className="agent-go" onClick={() => onSend(draft)}>Send</button>
          <button type="button" onClick={() => onCancel(draft)}>Cancel</button>
        </div>
      )}
    </div>
  )
}

function ActionView({ action, status, onRun, onCancel }: {
  action: AgentAction
  status?: string
  onRun: (action: AgentAction) => void
  onCancel: (action: AgentAction) => void
}) {
  const isWindows = action.kind.startsWith('windows_')
  const path = typeof action.params.path === 'string' ? action.params.path : ''
  const content = typeof action.params.content === 'string' ? action.params.content : ''
  const app = typeof action.params.app === 'string' ? action.params.app : ''

  return (
    <div className="agent-card agent-draft">
      <h4>{isWindows ? 'Windows action - AWAITING APPROVAL' : 'Phone action - NOT DONE YET'}</h4>
      <p>{action.summary}</p>
      {action.kind === 'windows_create_text_file' && (
        <>
          <p className="agent-field"><span>New file</span>{path}</p>
          <p className="agent-field agent-body"><span>Content preview</span>{content.slice(0, 1600)}{content.length > 1600 ? '… (preview truncated)' : ''}</p>
          <p className="agent-status">The PC will create a new file only. Existing files will never be overwritten.</p>
        </>
      )}
      {action.kind === 'windows_open_app' && <p className="agent-field"><span>App</span>{app}</p>}
      {status ? (
        <p className="agent-status">{status}</p>
      ) : (
        <div className="agent-row">
          <button type="button" className="agent-go" onClick={() => onRun(action)}>{isWindows ? 'Approve & do it' : 'Do it'}</button>
          <button type="button" onClick={() => onCancel(action)}>Cancel</button>
        </div>
      )}
    </div>
  )
}

export default function MessageExtras({
  cards, files, drafts, actions, draftStatus, actionStatus, onSend, onCancel, onRunAction, onCancelAction,
}: Props) {
  const cardList = Array.isArray(cards) ? cards : []
  const fileList = Array.isArray(files) ? files : []
  const draftList = Array.isArray(drafts) ? drafts : []
  const actionList = Array.isArray(actions) ? actions : []
  if (!cardList.length && !fileList.length && !draftList.length && !actionList.length) return null
  return (
    <div className="agent-extras">
      {cardList.map((card, i) => <CardView card={card} index={i} key={i} />)}
      {fileList.map(file => (
        <FileView file={file} key={file.url} />
      ))}
      {draftList.map(draft => (
        <DraftView key={draft.id} draft={draft} status={draftStatus[draft.id]} onSend={onSend} onCancel={onCancel} />
      ))}
      {actionList.map(action => (
        <ActionView key={action.id} action={action} status={actionStatus[action.id]}
          onRun={onRunAction} onCancel={onCancelAction} />
      ))}
    </div>
  )
}
