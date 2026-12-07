import { Capacitor, registerPlugin } from '@capacitor/core'

interface NovaSchedulerPlugin {
  schedule(options: { id: number; triggerAt: number; title?: string; body?: string; repeatMs?: number }): Promise<void>
  cancel(options: { id: number }): Promise<void>
}

const scheduler = registerPlugin<NovaSchedulerPlugin>('NovaScheduler')

export async function scheduleReminder(id: number, triggerAt: number, title: string, body: string, repeatMs?: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await scheduler.schedule({ id, triggerAt, title, body, repeatMs })
}

export async function cancelReminder(id: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await scheduler.cancel({ id })
}
