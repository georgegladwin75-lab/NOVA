import { Capacitor, registerPlugin } from '@capacitor/core'
import type { AgentAction } from './agentActions'
import { apiFetch } from './api'

interface NovaDevicePlugin {
  setAlarm(options: { hour: number; minutes: number; message: string }): Promise<void>
  setTimer(options: { seconds: number; message: string }): Promise<void>
  addEvent(options: {
    title: string
    begin: number
    end: number
    location: string
    description: string
  }): Promise<void>
  openApp(options: { app: string }): Promise<void>
  dial(options: { number: string }): Promise<void>
}

const device = registerPlugin<NovaDevicePlugin>('NovaDevice')

const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback)
const num = (value: unknown) => (typeof value === 'number' ? value : Number(value))

// Runs automatically for routine user-requested actions after NOVA creates an exact-action
// authorization capability. Calls remain confirmation-gated; calendar events hand off to the
// calendar form, where Android's own Save control remains under the user's control.
export async function runPhoneAction(action: AgentAction): Promise<{ spoken: string; text: string }> {
  const p = action.params
  let sessionToken = ''
  let started = false
  const report = async (status: 'started' | 'completed' | 'failed' | 'handoff_ready', failureReason?: string) => {
    const response = await apiFetch('/api/phone-action/progress', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken, status, ...(failureReason ? { failureReason } : {}) }),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(result.error || 'Phone-action history update failed.')
  }
  const finish = async (status: 'completed' | 'failed' | 'handoff_ready') => {
    try { await report(status); return true } catch { return false }
  }
  try {
    // Consume the server-signed, exact-action approval before any native or dialer side effect.
    const authorization = await apiFetch('/api/phone-action/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: action.id, kind: action.kind, summary: action.summary, params: p, approvalToken: action.approvalToken }),
    })
    const authorizationResult = await authorization.json().catch(() => ({}))
    if (!authorization.ok || authorizationResult.authorized !== true || typeof authorizationResult.sessionToken !== 'string') {
      throw new Error(authorizationResult.error || 'Phone-action approval was rejected.')
    }
    sessionToken = authorizationResult.sessionToken
    if (!Capacitor.isNativePlatform()) {
      if (action.kind === 'call') {
        await report('started'); started = true
        window.open(`tel:${encodeURIComponent(text(p.number))}`, '_blank')
        const auditRecordedCallWeb = await finish('handoff_ready')
        return { spoken: auditRecordedCallWeb ? 'Opening the dialer.' : 'Opening the dialer. Action history could not be updated.', text: auditRecordedCallWeb ? 'Opened the dialer.' : 'Dialer opened; history update unavailable.' }
      }
      await report('failed')
      return {
        spoken: 'Phone actions only work in the NOVA Android app.',
        text: 'Phone actions only work in the NOVA Android app.',
      }
    }

    await report('started'); started = true
    switch (action.kind) {
      case 'alarm':
        await device.setAlarm({ hour: num(p.hour), minutes: num(p.minute ?? p.minutes), message: text(p.message, 'NOVA') })
        const auditRecordedAlarm = await finish('completed')
        return { spoken: auditRecordedAlarm ? 'The alarm is set.' : 'The alarm is set, but action history could not be updated.', text: auditRecordedAlarm ? 'Alarm set.' : 'Alarm set; history update unavailable.' }
      case 'timer':
        await device.setTimer({ seconds: num(p.seconds), message: text(p.message, 'NOVA') })
        const auditRecordedTimer = await finish('completed')
        return { spoken: auditRecordedTimer ? 'The timer has started.' : 'The timer has started, but action history could not be updated.', text: auditRecordedTimer ? 'Timer started.' : 'Timer started; history update unavailable.' }
      case 'calendar_event': {
        const begin = new Date(text(p.start)).getTime()
        const end = p.end ? new Date(text(p.end)).getTime() : begin + 3600000
        if (!Number.isFinite(begin) || !Number.isFinite(end)) throw new Error('The date was not clear.')
        await device.addEvent({
          title: text(p.title, 'Event'),
          begin,
          end,
          location: text(p.location),
          description: text(p.description),
        })
        const auditRecordedCalendar = await finish('handoff_ready')
        return {
          spoken: auditRecordedCalendar ? 'I opened your calendar. Please tap Save to add the event.' : 'Calendar opened, but action history could not be updated. Please tap Save to add the event.',
          text: auditRecordedCalendar ? 'Calendar opened. Tap Save to add the event.' : 'Calendar opened; history update unavailable. Tap Save to add the event.',
        }
      }
      case 'open_app':
        await device.openApp({ app: text(p.app) })
        const auditRecordedApp = await finish('completed')
        return { spoken: auditRecordedApp ? `Opening ${text(p.app)}.` : `Opened ${text(p.app)}, but action history could not be updated.`, text: auditRecordedApp ? `Opened ${text(p.app)}.` : `Opened ${text(p.app)}; history update unavailable.` }
      case 'call':
        await device.dial({ number: text(p.number) })
        const auditRecordedCall = await finish('handoff_ready')
        return {
          spoken: auditRecordedCall ? 'I opened the dialer. Please press call.' : 'Dialer opened, but action history could not be updated. Please press call.',
          text: auditRecordedCall ? 'Dialer opened. Press call to dial.' : 'Dialer opened; history update unavailable. Press call to dial.',
        }
    }
  } catch (error) {
    if (sessionToken && started) {
      const failureReason = error instanceof Error ? error.message : 'The action could not be completed.'
      await report('failed', failureReason).catch(() => {})
    }
    const message = error instanceof Error ? error.message : 'It did not work.'
    return { spoken: `That did not work. ${message}`, text: `Failed: ${message}` }
  }
}
