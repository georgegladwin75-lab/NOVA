import { Capacitor, registerPlugin } from '@capacitor/core'

interface NovaSchedulerPlugin {
  requestNotificationPermission(): Promise<{ granted: boolean }>
  schedule(options: { id: number; triggerAt: number; title?: string; body?: string; repeatMs?: number }): Promise<{ exact: boolean }>
  cancel(options: { id: number }): Promise<void>
  getPendingIds(): Promise<{ ids: number[] }>
  getBlockedIds(): Promise<{ ids: number[] }>
}

const scheduler = registerPlugin<NovaSchedulerPlugin>('NovaScheduler')

export async function scheduleReminder(id: number, triggerAt: number, title: string, body: string, repeatMs?: number): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  const permission = await scheduler.requestNotificationPermission()
  if (!permission.granted) throw new Error('NOVA needs notification permission to deliver reminders.')
  const result = await scheduler.schedule({ id, triggerAt, title, body, repeatMs })
  return result.exact === true
}

export async function getPendingReminderIds(): Promise<number[] | null> {
  if (!Capacitor.isNativePlatform()) return null
  const result = await scheduler.getPendingIds()
  return Array.isArray(result.ids)
    ? result.ids.filter((id) => Number.isSafeInteger(id) && id > 0)
    : []
}

export async function cancelReminder(id: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await scheduler.cancel({ id })
}

export async function getBlockedReminderIds(): Promise<number[]> {
  if (!Capacitor.isNativePlatform()) return []
  const result = await scheduler.getBlockedIds()
  return Array.isArray(result.ids)
    ? result.ids.filter((id) => Number.isSafeInteger(id) && id > 0)
    : []
}
