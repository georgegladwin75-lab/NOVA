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
