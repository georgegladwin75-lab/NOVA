import { Capacitor, registerPlugin } from '@capacitor/core'
import { apiFetch } from './api'
import type { AgentAction } from './agentActions'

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
  try {
    if (action.kind === 'windows_create_text_file' || action.kind === 'windows_open_app') {
      const response = await apiFetch('/api/windows/approve-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: action.kind, params: p, approved: true }),
      }, 65000)
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Windows Companion action failed.')
      if (action.kind === 'windows_create_text_file') {
        return { spoken: 'The text file was created on your Windows PC.', text: `Created ${text(p.path, 'the text file')} on ${payload.deviceName || 'your Windows PC'}.` }
      }
      return { spoken: `Opening ${text(p.app, 'the app')} on your Windows PC.`, text: `Opened ${text(p.app, 'the app')} on ${payload.deviceName || 'your Windows PC'}.` }
    }

    if (!Capacitor.isNativePlatform()) {
      if (action.kind === 'call') {
        window.open(`tel:${encodeURIComponent(text(p.number))}`, '_blank')
        return { spoken: 'Opening the dialer.', text: 'Opened the dialer.' }
      }
      return {
        spoken: 'Phone actions only work in the NOVA Android app.',
        text: 'Phone actions only work in the NOVA Android app.',
      }
    }

    switch (action.kind) {
      case 'alarm':
        await device.setAlarm({ hour: num(p.hour), minutes: num(p.minutes), message: text(p.message, 'NOVA') })
        return { spoken: 'The alarm is set.', text: 'Alarm set.' }
      case 'timer':
        await device.setTimer({ seconds: num(p.seconds), message: text(p.message, 'NOVA') })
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
        return {
          spoken: 'I opened your calendar. Please tap Save to add the event.',
          text: 'Calendar opened. Tap Save to add the event.',
        }
      }
      case 'open_app':
        await device.openApp({ app: text(p.app) })
        return { spoken: `Opening ${text(p.app)}.`, text: `Opened ${text(p.app)}.` }
      case 'call':
        await device.dial({ number: text(p.number) })
        return {
          spoken: 'I opened the dialer. Please press call.',
          text: 'Dialer opened. Press call to dial.',
        }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'It did not work.'
    return { spoken: `That did not work. ${message}`, text: `Failed: ${message}` }
  }
}
