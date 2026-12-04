import type { MemoryItem } from './memoryManager'
import { isSafeMemoryContent } from './memoryManager'

export type MemoryBackup = {
  format: 'nova-memory-backup'
  version: 1
  exportedAt: string
  memories: MemoryItem[]
}

const MAX_BACKUP_BYTES = 100 * 1024
const MAX_MEMORIES = 500

export function createMemoryBackup(memories: MemoryItem[], now = new Date()): MemoryBackup {
  if (!Array.isArray(memories) || memories.length > MAX_MEMORIES) {
    throw new Error('Memory backup exceeds the supported item limit.')
  }

  const seen = new Set<string>()
  const safeMemories = memories.filter(item => {
    if (!item || typeof item.id !== 'string' || !isSafeMemoryContent(item.content) ||
        !Number.isFinite(item.createdAt) || item.createdAt <= 0) return false
    const normalized = item.content.toLocaleLowerCase().trim().replace(/\s+/g, ' ')
    if (seen.has(normalized)) return false
    seen.add(normalized)
    return true
  })

  return {
    format: 'nova-memory-backup',
    version: 1,
    exportedAt: now.toISOString(),
    memories: safeMemories.map(item => ({
      id: item.id,
      content: item.content,
      createdAt: item.createdAt,
      pinned: item.pinned === true,
      importance: item.importance === 'important' ? 'important' : 'normal',
      expiresAt: item.expiresAt ?? null,
    })),
  }
}

export function parseMemoryBackup(json: string): MemoryItem[] {
  if (typeof json !== 'string' || new TextEncoder().encode(json).byteLength > MAX_BACKUP_BYTES) {
    throw new Error('Backup file is too large.')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('Backup file is not valid JSON.')
  }

  if (!parsed || typeof parsed !== 'object') throw new Error('Unsupported backup format.')
  const backup = parsed as Partial<MemoryBackup>
  if (backup.format !== 'nova-memory-backup' || backup.version !== 1 ||
      !Array.isArray(backup.memories) || backup.memories.length > MAX_MEMORIES) {
    throw new Error('Unsupported or invalid NOVA memory backup.')
  }

  const result: MemoryItem[] = []
  const seen = new Set<string>()
  for (const raw of backup.memories) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as MemoryItem
    if (typeof item.id !== 'string' || item.id.length > 128 ||
        !isSafeMemoryContent(item.content) || !Number.isFinite(item.createdAt) ||
        item.createdAt <= 0) continue

    const normalized = item.content.toLocaleLowerCase().trim().replace(/\s+/g, ' ')
    if (seen.has(normalized)) continue
    seen.add(normalized)
    const expiresAt = item.expiresAt === null || item.expiresAt === undefined
      ? null
      : Number.isFinite(item.expiresAt) && item.expiresAt > 0 ? item.expiresAt : null
    result.push({
      id: item.id,
      content: item.content.trim(),
      createdAt: item.createdAt,
      pinned: item.pinned === true,
      importance: item.importance === 'important' ? 'important' : 'normal',
      expiresAt,
    })
  }

  return result
}
