import { createId } from './createId'
export type MemoryItem = {
  id: string
  content: string
  createdAt: number
  pinned: boolean
  importance: 'normal' | 'important'
  expiresAt: number | null
}

export type MemorySettings = {
  pinned?: boolean
  importance?: 'normal' | 'important'
  expiresAt?: number | null
}

const MEMORY_KEY = 'nova-memory'

const SENSITIVE_MEMORY = /password|passcode|api.?key|secret|token|otp|medical|health|diagnos|medication|bank|credit.?card|debit.?card|financial|account.?number|phone|email|address|precise.?location|aadhaar|passport/i
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
const PHONE_PATTERN = /(?:\+?\d[\d .()-]{8,}\d)/
const LONG_ID_PATTERN = /\b\d{12}\b/

export function isSafeMemoryContent(content: string): boolean {
  return typeof content === 'string' &&
    content.trim().length > 0 &&
    content.trim().length <= 200 &&
    !SENSITIVE_MEMORY.test(content) &&
    !EMAIL_PATTERN.test(content) &&
    !PHONE_PATTERN.test(content) &&
    !LONG_ID_PATTERN.test(content)
}


function readMemory(): MemoryItem[] {
  try {
    const data = JSON.parse(localStorage.getItem(MEMORY_KEY) || '[]')

    if (!Array.isArray(data)) return []

    return data
      .filter(item =>
        item &&
        typeof item.id === 'string' &&
        typeof item.content === 'string' &&
        typeof item.createdAt === 'number' &&
        isSafeMemoryContent(item.content)
      )
      .map(item => ({
        id: item.id,
        content: item.content,
        createdAt: item.createdAt,
        pinned: item.pinned === true,
        importance: item.importance === 'important' ? 'important' as const : 'normal' as const,
        expiresAt: Number.isFinite(item.expiresAt) && item.expiresAt > 0 ? item.expiresAt : null,
      }))
  } catch {
    return []
  }
}

export function getMemories(): MemoryItem[] {
  const memories = readMemory()
  const active = memories.filter(memory =>
    memory.pinned || memory.expiresAt === null || memory.expiresAt > Date.now()
  )
  if (active.length !== memories.length) {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(active))
  }
  return active
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
}

export function saveMemory(content: string): MemoryItem {
  const cleanContent = content.trim()

  if (!isSafeMemoryContent(cleanContent)) {
    throw new Error('Invalid memory content.')
  }

  const memories = getMemories()
  const normalized = normalize(cleanContent)

  const existing = memories.find(
    item => normalize(item.content) === normalized
  )

  if (existing) return existing

  const memory: MemoryItem = {
    id: createId(),
    content: cleanContent,
    createdAt: Date.now(),
    pinned: false,
    importance: 'normal',
    expiresAt: null,
  }

  memories.push(memory)

  localStorage.setItem(MEMORY_KEY, JSON.stringify(memories))

  return memory
}

export function updateMemory(
  id: string,
  content: string
): MemoryItem {
  const cleanContent = content.trim()

  if (!isSafeMemoryContent(cleanContent)) {
    throw new Error('Invalid memory content.')
  }

  const memories = getMemories()
  const index = memories.findIndex(item => item.id === id)

  if (index === -1) {
    throw new Error('Memory not found.')
  }

  const duplicate = memories.some(
    (item, itemIndex) =>
      itemIndex !== index &&
      normalize(item.content) === normalize(cleanContent)
  )

  if (duplicate) {
    throw new Error('This memory already exists.')
  }

  const updated: MemoryItem = {
    ...memories[index],
    content: cleanContent,
  }

  memories[index] = updated

  localStorage.setItem(MEMORY_KEY, JSON.stringify(memories))

  return updated
}

export function updateMemorySettings(id: string, settings: MemorySettings): MemoryItem {
  const memories = getMemories()
  const index = memories.findIndex(item => item.id === id)
  if (index === -1) throw new Error('Memory not found.')

  const current = memories[index]
  const expiresAt = settings.expiresAt === undefined
    ? current.expiresAt
    : settings.expiresAt
  if (settings.expiresAt !== undefined && expiresAt !== null &&
      (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) {
    throw new Error('Expiry must be a future date or never.')
  }
  const updated: MemoryItem = {
    ...current,
    pinned: settings.pinned ?? current.pinned,
    importance: settings.importance ?? current.importance,
    expiresAt,
  }
  memories[index] = updated
  localStorage.setItem(MEMORY_KEY, JSON.stringify(memories))
  return updated
}

export function deleteMemory(id: string): void {
  const memories = readMemory().filter(item => item.id !== id)
  localStorage.setItem(MEMORY_KEY, JSON.stringify(memories))
}

export function clearMemories(): void {
  localStorage.removeItem(MEMORY_KEY)
}
const MEMORY_STOP_WORDS = new Set([
  'about', 'after', 'again', 'also', 'and', 'are', 'but', 'can', 'could',
  'did', 'does', 'for', 'from', 'have', 'how', 'into', 'just', 'like',
  'more', 'most', 'not', 'now', 'of', 'on', 'or', 'our', 'please',
  'should', 'some', 'that', 'the', 'their', 'them', 'then', 'there',
  'this', 'those', 'was', 'what', 'when', 'where', 'which', 'who',
  'why', 'will', 'with', 'would', 'you', 'your',
])

function memoryTerms(text: string): string[] {
  return (text.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [])
    .filter(term => !MEMORY_STOP_WORDS.has(term))
}

export function rankMemoriesForContext(
  memories: MemoryItem[],
  query: string,
  limit = 8
): MemoryItem[] {
  if (!Array.isArray(memories) || !Number.isFinite(limit) || limit <= 0) return []
  const boundedLimit = Math.min(20, Math.floor(limit))
  const queryTerms = [...new Set(memoryTerms(query))]
  if (queryTerms.length === 0) {
    return [...memories]
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) ||
        Number(b.importance === 'important') - Number(a.importance === 'important') ||
        b.createdAt - a.createdAt)
      .slice(0, boundedLimit)
  }

  const querySet = new Set(queryTerms)
  const scored = memories.map((memory, index) => {
    const terms = memoryTerms(memory.content)
    const termSet = new Set(terms)
    let overlap = 0
    for (const term of querySet) {
      if (termSet.has(term)) overlap += 1
    }
    const coverage = overlap / querySet.size
    const phraseMatch = memory.content.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    const score = (coverage * 3) + (phraseMatch ? 2 : 0) +
      (overlap / Math.max(terms.length, 1)) +
      (memory.pinned ? 100 : 0) +
      (memory.importance === 'important' ? 2 : 0)
    return { memory, index, score }
  })

  return scored
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score ||
      b.memory.createdAt - a.memory.createdAt ||
      a.index - b.index)
    .slice(0, boundedLimit)
    .map(item => item.memory)
}
