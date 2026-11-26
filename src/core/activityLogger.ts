import { createId } from './createId'
export type ActivityEvent = {
  id: string
  action: string
  details: string
  timestamp: number
}

const ACTIVITY_KEY = 'nova-activity'
const MAX_EVENTS = 200

export function getActivityLog(): ActivityEvent[] {
  try {
    return JSON.parse(localStorage.getItem(ACTIVITY_KEY) || '[]')
  } catch {
    return []
  }
}

export function logActivity(
  action: string,
  details = '',
): ActivityEvent {
  const event: ActivityEvent = {
    id: createId(),
    action,
    details,
    timestamp: Date.now(),
  }

  const events = [...getActivityLog(), event].slice(-MAX_EVENTS)

  localStorage.setItem(ACTIVITY_KEY, JSON.stringify(events))

  return event
}

export function clearActivityLog(): void {
  localStorage.removeItem(ACTIVITY_KEY)
}
