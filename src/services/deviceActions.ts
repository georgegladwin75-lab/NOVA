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

// Runs only after the user said yes (or tapped Do it). Alarms and timers are set quietly;
// calendar events open the calendar form so you press Save; calls only open the dialer.
export async function runPhoneAction(action: AgentAction): Promise<{ spoken: string; text: string }> {
  const p = action.params
  let sessionToken = ''
  let started = false
  const report = async (status: 'started' | 'completed' | 'failed' | 'handoff_ready') => {
    const response = await apiFetch('/api/phone-action/progress', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken, status }),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(result.error || 'Phone-action history update failed.')
  }
  try {
    // Consume the server-signed, exact-action approval before any native or dialer side effect.
    const authorization = await apiFetch('/api/phone-action/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: action.id, kind: action.kind, params: p, approvalToken: action.approvalToken }),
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
        await report('handoff_ready')
        return { spoken: 'Opening the dialer.', text: 'Opened the dialer.' }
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
        await device.setAlarm({ hour: num(p.hour), minutes: num(p.minutes), message: text(p.message, 'NOVA') })
        await report('completed')
        return { spoken: 'The alarm is set.', text: 'Alarm set.' }
      case 'timer':
        await device.setTimer({ seconds: num(p.seconds), message: text(p.message, 'NOVA') })
        await report('completed')
        return { spoken: 'The timer has started.', text: 'Timer started.' }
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
        await report('handoff_ready')
        return {
          spoken: 'I opened your calendar. Please tap Save to add the event.',
          text: 'Calendar opened. Tap Save to add the event.',
        }
      }
      case 'open_app':
        await device.openApp({ app: text(p.app) })
        await report('completed')
        return { spoken: `Opening ${text(p.app)}.`, text: `Opened ${text(p.app)}.` }
      case 'call':
        await device.dial({ number: text(p.number) })
        await report('handoff_ready')
        return {
          spoken: 'I opened the dialer. Please press call.',
          text: 'Dialer opened. Press call to dial.',
        }
    }
  } catch (error) {
    if (sessionToken && started) {
      await report('failed').catch(() => {})
    }
    const message = error instanceof Error ? error.message : 'It did not work.'
    return { spoken: `That did not work. ${message}`, text: `Failed: ${message}` }
  }
}
