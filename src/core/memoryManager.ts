import { createId } from './createId'
export type MemoryItem = {
  id: string
  content: string
  createdAt: number
}

const MEMORY_KEY = 'nova-memory'
const MEMORY_ENABLED_KEY = 'nova-memory-auto-enabled'

// Automatic memory is opt-in. Existing saved memories remain available.
export function isMemoryEnabled(): boolean {
  try { return localStorage.getItem(MEMORY_ENABLED_KEY) === 'true' } catch { return false }
}

export function setMemoryEnabled(enabled: boolean): void {
  localStorage.setItem(MEMORY_ENABLED_KEY, enabled ? 'true' : 'false')
}

const SENSITIVE_MEMORY = /password|passcode|api.?key|secret|token|otp|medical|health|diagnos|medication|bank|credit.?card|debit.?card|financial|account.?number|phone.?number|email.?address|home.?address|precise.?location|aadhaar|passport|religion|religious|political|sexual.?orientation|sex.?life|\brace\b|ethnic|trade.?union|union.?membership|criminal.?history|criminal.?record|disability|immigration.?status|gender.?identity/i

export function isSafeMemoryContent(content: string): boolean {
  return typeof content === 'string' &&
    content.trim().length > 0 &&
    content.trim().length <= 200 &&
    !SENSITIVE_MEMORY.test(content)
}


function readMemory(): MemoryItem[] {
  try {
    const data = JSON.parse(localStorage.getItem(MEMORY_KEY) || '[]')

    if (!Array.isArray(data)) return []

    return data.filter(
      (item): item is MemoryItem =>
        item &&
        typeof item.id === 'string' &&
        typeof item.content === 'string' &&
        typeof item.createdAt === 'number' &&
      isSafeMemoryContent(item.content)
    )
  } catch {
    return []
  }
}

export function getMemories(): MemoryItem[] {
  return readMemory()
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

  const memories = readMemory()
  const normalized = normalize(cleanContent)

  const existing = memories.find(
    item => normalize(item.content) === normalized
  )

  if (existing) return existing

  const memory: MemoryItem = {
    id: createId(),
    content: cleanContent,
    createdAt: Date.now(),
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

  const memories = readMemory()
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

export function deleteMemory(id: string): void {
  const memories = readMemory().filter(item => item.id !== id)
  localStorage.setItem(MEMORY_KEY, JSON.stringify(memories))
}

export function clearMemories(): void {
  localStorage.removeItem(MEMORY_KEY)
}