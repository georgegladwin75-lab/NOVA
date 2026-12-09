import { Capacitor, registerPlugin } from '@capacitor/core'

interface NovaSchedulerPlugin {
  schedule(options: { id: number; triggerAt: number; title?: string; body?: string; repeatMs?: number }): Promise<void>
  cancel(options: { id: number }): Promise<void>
}

const scheduler = registerPlugin<NovaSchedulerPlugin>('NovaScheduler')

export async function scheduleReminder(id: number, triggerAt: number, title: string, body: string, repeatMs?: number): Promise<void> {
  if (!Number.isInteger(id) || id < 1 || id > 0x7fffffff) {
    throw new Error('Reminder ID must be a positive Android-safe integer.')
  }
  if (!Number.isFinite(triggerAt) || triggerAt <= Date.now()) {
    throw new Error('Reminder time must be in the future.')
  }
  if (!Capacitor.isNativePlatform()) return
  await scheduler.schedule({ id, triggerAt, title: title.slice(0, 160), body: body.slice(0, 500), repeatMs })
}

export async function cancelReminder(id: number): Promise<void> {
  if (!Number.isInteger(id) || id < 1 || id > 0x7fffffff) {
    throw new Error('Reminder ID must be a positive Android-safe integer.')
  }
  if (!Capacitor.isNativePlatform()) return
  await scheduler.cancel({ id })
}
