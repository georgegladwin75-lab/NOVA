import { apiFetch } from './api'
import { openExternalUrl } from './nativeShell'
import { sendSmsNative, openWhatsAppNative } from './smsService'
import { Capacitor } from '@capacitor/core'

export type AgentCard = {
  type: 'text' | 'list' | 'steps' | 'chart' | 'stat'
  title: string
  body: string
  items: string[]
  data: { label: string; value: number }[]
  unit: string
  image: string
  links: { title: string; url: string }[]
}

export type AgentFile = { name: string; url: string }

export type AgentDraft = {
  id: string
  kind: 'email' | 'sms' | 'whatsapp'
  to: string
  subject: string
  body: string
  attachments?: string[]
  approvalToken: string
  sendNow?: boolean
}

export type AgentAction = {
  id: string
  kind: 'alarm' | 'timer' | 'calendar_event' | 'open_app' | 'call'
  summary: string
  params: Record<string, unknown>
  approvalToken: string
  runNow?: boolean
}

export type DraftResult = { spoken: string; text: string }

// Sending happens only here, after the user said yes or tapped Send.
export async function sendDraft(draft: AgentDraft): Promise<DraftResult> {
  try {
    const response = await apiFetch('/api/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: draft.id, approvalToken: draft.approvalToken }),
    })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.error || 'Could not send.')

    if (payload.mode === 'sent') return { spoken: 'Sent.', text: 'Sent.' }

    if (typeof payload.url === 'string') {
      const isWhatsapp = draft.kind === 'whatsapp'
      const isSms = draft.kind === 'sms'
      if (Capacitor.isNativePlatform() && isSms) {
        try {
          await sendSmsNative(draft.to, draft.body)
          return {
            spoken: 'Opened your SMS app with the message ready. Tap Send there to finish.',
            text: 'SMS composer opened. The message has not been sent; tap Send to finish.',
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Could not send.'
          // Fall back to the SMS app handoff.
          await openExternalUrl(payload.url).catch(() => undefined)
          return { spoken: `Could not send silently. ${message} Opening the messaging app instead.`, text: `Not sent: ${message}` }
        }
      }
      if (Capacitor.isNativePlatform() && isWhatsapp) {
        try {
          await openWhatsAppNative(draft.to, draft.body)
          return {
            spoken: 'Opened WhatsApp with the message ready. Tap Send there to finish.',
            text: 'Opened WhatsApp. Tap Send to finish.',
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Could not open WhatsApp.'
          await openExternalUrl(payload.url).catch(() => undefined)
          return { spoken: `Could not open WhatsApp. ${message}`, text: `Failed: ${message}` }
        }
      }
      await openExternalUrl(payload.url).catch(() => undefined)
      const note = typeof payload.note === 'string' && payload.note ? ` ${payload.note}` : ''
      return {
        spoken: `Opening your app. Please tap Send there to finish.${note}`,
        text: `Opened in your app. Tap Send there to finish.${note}`,
      }
    }
    return { spoken: 'Done.', text: 'Done.' }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not send.'
    return { spoken: `It was not sent. ${message}`, text: `Not sent: ${message}` }
  }
}

export async function discardDraft(id: string): Promise<void> {
  try {
    await apiFetch('/api/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
  } catch {
    /* the draft expires on its own after 15 minutes */
  }
}

export function describeDraft(draft: AgentDraft): string {
  const to = draft.to.includes('@')
    ? draft.to.replace('@', ' at ').replace(/\./g, ' dot ')
    : draft.to.split('').join(' ')
  const subject = draft.subject ? ` Subject: ${draft.subject}.` : ''
  const attached = draft.attachments?.length ? ` With ${draft.attachments.length} attachment: ${draft.attachments.join(', ')}.` : ''
  return `Here is the ${draft.kind} to ${to}.${subject}${attached} It says: ${draft.body}. Shall I send it?`
}

// The yes/no decision is made here with fixed rules, never by the AI.
// Only a short, clear yes returns 'yes'. Anything unclear never sends.
const clean = (text: string) =>
  text.toLowerCase().replace(/[^\p{L}\p{M}' ]+/gu, ' ').replace(/\s+/g, ' ').trim()

const YES = new Set([
  'yes', 'yeah', 'yep', 'yup', 'sure', 'ok', 'okay', 'yes please', 'please do', 'send it', 'send',
  'yes send it', 'yes send', 'go ahead', 'yes go ahead', 'do it', 'yes do it', 'please send it', 'sure send it',
  'അതെ', 'ശരി', 'അയക്കൂ', 'അയക്കു', 'അയക്കുക', 'അയച്ചോളൂ', 'അതെ അയക്കൂ', 'ശരി അയക്കൂ',
  'athe', 'ayakku', 'ayakkoo', 'sheri', 'shari', 'athe ayakku', 'sheri ayakku',
])
const NO_WORDS = new Set([
  'no', 'nope', 'nah', "don't", 'dont', 'cancel', 'stop', 'nevermind', 'wait',
  'വേണ്ട', 'വേണ്ടാ', 'ഇല്ല', 'നിർത്തൂ', 'venda', 'vendaa', 'illa', 'ille', 'nirthu',
])
const EDIT_WORDS = new Set([
  'change', 'edit', 'rewrite', 'instead', 'add', 'remove', 'replace', 'shorter', 'longer',
  'മാറ്റൂ', 'മാറ്റുക', 'maattu', 'mattu',
])

export type Verdict = 'yes' | 'no' | 'edit' | 'unclear' | 'none'

export function classifyAnswer(text: string): Verdict {
  const c = clean(text || '')
  if (!c) return 'none'
  const words = c.split(' ')
  if (words.some(w => EDIT_WORDS.has(w))) return 'edit'
  if (words.some(w => NO_WORDS.has(w)) || /do not|never mind|hold on/.test(c)) return 'no'
  if (YES.has(c)) return 'yes'
  return 'unclear'
}
