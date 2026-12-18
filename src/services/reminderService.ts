// Minimal on-device reminder scheduler backed by localStorage + the
// Notification API. Reminders are best-effort: they fire while the app is
// running (or shortly after, when the OS allows).

export type Reminder = {
  id: string
  title: string
  when: number
  fired: boolean
  delivery?: 'native' | 'web'
}

const KEY = 'nova-reminders'

export function loadReminders(): Reminder[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]')
    if (!Array.isArray(raw)) return []
    const normalized: Reminder[] = raw
      .filter((r) => r && typeof r.when === 'number' && (typeof r.title === 'string' || typeof r.text === 'string'))
      .map((r) => ({
        id: typeof r.id === 'string' ? r.id : `legacy-${String(r.id)}`,
        title: typeof r.title === 'string' ? r.title : String(r.text || 'Reminder'),
        when: r.when,
        fired: r.fired === true,
        delivery: r.delivery === 'native' ? 'native' : 'web',
      }))
    // Migrate the older chat-panel format (numeric id + text) to the shared format.
    if (JSON.stringify(raw) !== JSON.stringify(normalized)) {
      localStorage.setItem(KEY, JSON.stringify(normalized))
    }
    return normalized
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

function createReminder(title: string, when: number): Reminder {
  return {
    id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: title.trim() || 'Reminder',
    when,
    fired: false,
  }
}

function nativeReminderId(id: string): number {
  return Array.from(id).reduce((hash, char) => ((hash * 31) + char.charCodeAt(0)) >>> 0, 7) % 2147483647
}

function persistReminder(reminder: Reminder, arm = true): Reminder {
  const reminders = loadReminders()
  reminders.push(reminder)
  saveReminders(reminders)
  if (arm) armReminder(reminder)
  return reminder
}

export function scheduleReminder(title: string, when: number): Reminder {
  return persistReminder(createReminder(title, when))
}

/** Schedule with Android first. A rejected native schedule must never look successful in NOVA. */
export async function scheduleReminderWithDelivery(
  title: string,
  when: number,
  deliver: (id: number, when: number, title: string, body: string) => Promise<boolean>,
): Promise<Reminder & { exact: boolean }> {
  const reminder = { ...createReminder(title, when), delivery: 'native' as const }
  const exact = await deliver(nativeReminderId(reminder.id), when, 'NOVA reminder', reminder.title)
  persistReminder(reminder, false)
  return { ...reminder, exact }
}

export function getNativeReminderId(id: string): number {
  return nativeReminderId(id)
}

export function cancelReminder(id: string): void {
  const timer = timers.get(id)
  if (timer) {
    clearTimeout(timer)
    timers.delete(id)
  }
  saveReminders(loadReminders().filter((r) => r.id !== id))
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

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
  if (reminder.fired || reminder.delivery === 'native') return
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
  const reminders = loadReminders()
  for (const reminder of reminders) armReminder(reminder)
  // Re-register pending reminders with Android after app upgrades or process restarts.
  void import('./schedulerService').then(async ({ scheduleReminder }) => {
    for (const reminder of reminders) {
      if (reminder.fired || reminder.when <= Date.now()) continue
      const id = Array.from(reminder.id).reduce((hash, char) => ((hash * 31) + char.charCodeAt(0)) >>> 0, 7) % 2147483647
      await scheduleReminder(id, reminder.when, 'NOVA reminder', reminder.title).catch(() => undefined)
    }
  }).catch(() => undefined)
}