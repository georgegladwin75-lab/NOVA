// Minimal on-device reminder scheduler backed by localStorage + the
// Notification API. Reminders are best-effort: they fire while the app is
// running (or shortly after, when the OS allows).

export type Reminder = {
  id: string
  title: string
  when: number
  fired: boolean
  delivery?: 'native' | 'web'
  deliveryStatus?: 'scheduled' | 'delivered' | 'blocked' | 'unknown'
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
        deliveryStatus: r.deliveryStatus === 'blocked' || r.deliveryStatus === 'delivered' || r.deliveryStatus === 'scheduled' || r.deliveryStatus === 'unknown' ? r.deliveryStatus : undefined,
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
  const value = Array.from(id).reduce((hash, char) => ((hash * 31) + char.charCodeAt(0)) >>> 0, 7) % 2147483647
  // Android rejects zero request IDs. Preserve all existing non-zero mappings.
  return value === 0 ? 1 : value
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

/** Reconcile durable Android alarm state without treating a blocked notification as delivered. */
export function reconcileNativeReminderStates(
  reminders: Reminder[],
  pendingIds: number[],
  blockedIds: number[],
  now = Date.now(),
): Reminder[] {
  const pending = new Set(pendingIds)
  const blocked = new Set(blockedIds)
  return reminders.map((reminder) => {
    if (reminder.delivery !== 'native' || reminder.fired) return reminder
    const nativeId = nativeReminderId(reminder.id)
    if (blocked.has(nativeId)) {
      return { ...reminder, deliveryStatus: 'blocked' }
    }
    if (pending.has(nativeId)) {
      return { ...reminder, deliveryStatus: 'scheduled' }
    }
    if (reminder.when <= now) {
      // Android no longer has a pending alarm, but absence alone is not proof
      // that a notification was displayed (the OS may have removed its token).
      return { ...reminder, deliveryStatus: 'unknown' }
    }
    return reminder
  })
}

export async function startReminderScheduler(): Promise<void> {
  const reminders = loadReminders()
  for (const reminder of reminders) armReminder(reminder)

  // Reconcile Android's durable alarm records with NOVA's local reminder list.
  // A missing native record for an overdue one-time reminder is ambiguous:
  // Android may have accepted it, or the OS may have removed its alarm token.
  // Keep the reminder unconfirmed rather than falsely reporting delivery.
  try {
    const { scheduleReminder, getPendingReminderIds, getBlockedReminderIds } = await import('./schedulerService')
    const pendingIds = await getPendingReminderIds().catch(() => null)
    const blockedIds = await getBlockedReminderIds().catch(() => [])
    let current = loadReminders()

    if (pendingIds !== null) {
      const reconciled = reconcileNativeReminderStates(current, pendingIds, blockedIds)
      if (JSON.stringify(reconciled) !== JSON.stringify(current)) {
        current = reconciled
        saveReminders(current)
      }
    }

    // Re-arm future reminders after process restarts or app upgrades.
    for (const reminder of current) {
      if (reminder.fired || reminder.deliveryStatus === 'blocked' || reminder.when <= Date.now() || reminder.delivery !== 'native') continue
      await scheduleReminder(nativeReminderId(reminder.id), reminder.when, 'NOVA reminder', reminder.title).catch(() => undefined)
    }
  } catch {
    // The native scheduler may be unavailable on web builds; local reminders remain usable.
  }
}
