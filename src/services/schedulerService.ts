import { Capacitor, registerPlugin } from '@capacitor/core'

interface NovaSchedulerPlugin {
  requestNotificationPermission(): Promise<{ granted: boolean }>
  schedule(options: { id: number; triggerAt: number; title?: string; body?: string; repeatMs?: number }): Promise<void>
  cancel(options: { id: number }): Promise<void>
}

const scheduler = registerPlugin<NovaSchedulerPlugin>('NovaScheduler')

export async function scheduleReminder(id: number, triggerAt: number, title: string, body: string, repeatMs?: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  const permission = await scheduler.requestNotificationPermission()
  if (!permission.granted) throw new Error('NOVA needs notification permission to deliver reminders.')
  await scheduler.schedule({ id, triggerAt, title, body, repeatMs })
}

export async function cancelReminder(id: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await scheduler.cancel({ id })
}
