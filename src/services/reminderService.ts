// Persistent reminder records with native Android alarm scheduling when available.
// Browser timers remain a best-effort fallback and are not described as reliable background delivery.

import { Capacitor } from '@capacitor/core'
import { scheduleReminder as scheduleNativeAlarm, cancelReminder as cancelNativeAlarm } from './schedulerService'

export type Reminder = {
  id: string
  title: string
  when: number
  fired: boolean
}

const KEY = 'nova-reminders'

export function loadReminders(): Reminder[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((r) => r && (typeof r.id === 'string' || typeof r.id === 'number') &&
        (typeof r.title === 'string' || typeof r.text === 'string') && typeof r.when === 'number')
      .map((r) => ({
        id: String(r.id),
        title: typeof r.title === 'string' ? r.title : r.text,
        when: r.when,
        fired: r.fired === true
      }))
  } catch {
    return []
  }
}

export function saveReminders(reminders: Reminder[]): void {
  localStorage.setItem(KEY, JSON.stringify(reminders))
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (!('Notification' in window)) return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  const result = await Notification.requestPermission()
  return result === 'granted'
}

export function scheduleReminder(title: string, when: number): Reminder {
  const reminder: Reminder = {
    id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: title.trim() || 'Reminder',
    when,
    fired: false,
  }
  const reminders = loadReminders()
  reminders.push(reminder)
  saveReminders(reminders)
  if (Capacitor.isNativePlatform()) {
    void scheduleNativeAlarm(nativeAlarmId(reminder.id), reminder.when, 'NOVA reminder', reminder.title)
      .catch(() => {})
  } else {
    armReminder(reminder)
  }
  return reminder
}

export function cancelReminder(id: string): void {
  if (Capacitor.isNativePlatform()) void cancelNativeAlarm(nativeAlarmId(id)).catch(() => {})
  const timer = timers.get(id)
  if (timer) {
    clearTimeout(timer)
    timers.delete(id)
  }
  saveReminders(loadReminders().filter((r) => r.id !== id))
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

function nativeAlarmId(id: string): number {
  if (/^\\d+$/.test(id)) return Number(id) & 0x7fffffff
  let hash = 2166136261
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash & 0x7fffffff
}

function fire(reminder: Reminder): void {
  const reminders = loadReminders()
  const index = reminders.findIndex((r) => r.id === reminder.id)
  if (index >= 0) {
    reminders[index].fired = true
    saveReminders(reminders)
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification('NOVA reminder', { body: reminder.title })
    } catch {
      // ignore
    }
  }
}

export function armReminder(reminder: Reminder): void {
  if (reminder.fired) return
  const delay = reminder.when - Date.now()
  if (delay <= 0) {
    fire(reminder)
    return
  }
  if (timers.has(reminder.id)) return
  const timer = setTimeout(() => {
    timers.delete(reminder.id)
    if (reminder.when - Date.now() > 0) armReminder(reminder)
    else fire(reminder)
  }, Math.min(delay, 2147483647))
  timers.set(reminder.id, timer)
}

export function startReminderScheduler(): void {
  const native = Capacitor.isNativePlatform()
  const reminders = loadReminders()
  let changed = false

  for (const reminder of reminders) {
    if (native) {
      // Android owns delivery in the background; avoid a second WebView notification.
      if (!reminder.fired && reminder.when <= Date.now()) {
        reminder.fired = true
        changed = true
      } else if (!reminder.fired) {
        void scheduleNativeAlarm(nativeAlarmId(reminder.id), reminder.when, 'NOVA reminder', reminder.title).catch(() => {})
      }
    } else {
      armReminder(reminder)
    }
  }

  if (changed) saveReminders(reminders)
}