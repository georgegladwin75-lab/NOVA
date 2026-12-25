export type FollowUpStatus = 'open' | 'completed'
export type FollowUp = {
  id: string
  title: string
  dueAt: number
  context: string
  status: FollowUpStatus
  reminderId: string
  createdAt: number
  completedAt?: number
}
export type FollowUpPriority = 'overdue' | 'due' | 'upcoming'
export type PrioritizedFollowUp = FollowUp & { priority: FollowUpPriority }
export type FollowUpOverview = {
  items: PrioritizedFollowUp[]
  overdue: number
  due: number
  upcoming: number
}
const KEY = 'nova-follow-ups'
function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}
export function listFollowUps(): FollowUp[] {
  const store = storage()
  if (!store) return []
  try {
    const value = JSON.parse(store.getItem(KEY) || '[]')
    if (!Array.isArray(value)) return []
    return value.filter((item): item is FollowUp =>
      !!item && typeof item.id === 'string' && typeof item.title === 'string' &&
      Number.isFinite(item.dueAt) && (item.status === 'open' || item.status === 'completed') &&
      typeof item.reminderId === 'string'
    ).sort((a,b) => a.dueAt - b.dueAt)
  } catch { return [] }
}

/**
 * Produce a deterministic, deduplicated view for the proactive assistant UI.
 * Completed items are excluded. An item is overdue when its deadline has
 * passed, due during the current minute, and upcoming within the horizon.
 */
export function getFollowUpOverview(now = Date.now(), upcomingWindowMs = 24 * 60 * 60 * 1000): FollowUpOverview {
  const unique = new Map<string, FollowUp>()
  for (const item of listFollowUps()) {
    if (item.status !== 'open') continue
    const existing = unique.get(item.reminderId)
    if (!existing || item.dueAt < existing.dueAt) unique.set(item.reminderId, item)
  }
  const items: PrioritizedFollowUp[] = [...unique.values()]
    .filter(item => item.dueAt <= now + upcomingWindowMs)
    .map(item => ({
      ...item,
      priority: item.dueAt < now ? 'overdue' as const : item.dueAt <= now + 60_000 ? 'due' as const : 'upcoming' as const,
    }))
    .sort((a, b) => {
      const rank = { overdue: 0, due: 1, upcoming: 2 }
      return rank[a.priority] - rank[b.priority] || a.dueAt - b.dueAt
    })
  return {
    items,
    overdue: items.filter(item => item.priority === 'overdue').length,
    due: items.filter(item => item.priority === 'due').length,
    upcoming: items.filter(item => item.priority === 'upcoming').length,
  }
}

function save(items: FollowUp[]): void {
  const store = storage()
  if (store) store.setItem(KEY, JSON.stringify(items.slice(-250)))
}
export function createFollowUp(input: {title:string; dueAt:number; context?:string; reminderId:string}): FollowUp {
  const title = input.title.trim().slice(0,120)
  if (!title) throw new Error('Follow-up title is required.')
  if (!Number.isFinite(input.dueAt) || input.dueAt <= Date.now()) throw new Error('Follow-up time must be in the future.')
  if (!input.reminderId.trim()) throw new Error('A scheduled reminder is required.')
  const item: FollowUp = {
    id: `fu-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
    title, dueAt: input.dueAt, context: String(input.context || '').slice(0,500),
    status: 'open', reminderId: input.reminderId, createdAt: Date.now()
  }
  save([...listFollowUps(), item])
  return item
}
export function completeFollowUp(id: string): boolean {
  let found = false
  const items = listFollowUps().map(item => {
    if (item.id !== id || item.status === 'completed') return item
    found = true
    return {...item, status:'completed' as const, completedAt:Date.now()}
  })
  if (found) save(items)
  return found
}
export function removeFollowUp(id: string): boolean {
  const items = listFollowUps()
  const next = items.filter(item => item.id !== id)
  if (next.length === items.length) return false
  save(next)
  return true
}
