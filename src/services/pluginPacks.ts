// Installable plugin packs: small JSON bundles of prompts and tool hints.

export type PluginPack = {
  id: string
  name: string
  description: string
  prompts: string[]
  tools: string[]
}

const KEY = 'nova-plugins'

export function loadPacks(): PluginPack[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

function save(packs: PluginPack[]): void {
  localStorage.setItem(KEY, JSON.stringify(packs))
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

export function installPack(input: unknown): PluginPack {
  const raw = typeof input === 'string' ? JSON.parse(input) : input
  if (!raw || typeof raw !== 'object') throw new Error('Invalid plugin pack')
  const pack = raw as Record<string, unknown>
  if (typeof pack.name !== 'string' || !pack.name.trim()) throw new Error('Plugin pack needs a name')
  const installed: PluginPack = {
    id: typeof pack.id === 'string' && pack.id ? pack.id : `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: pack.name.trim(),
    description: typeof pack.description === 'string' ? pack.description : '',
    prompts: asStringArray(pack.prompts),
    tools: asStringArray(pack.tools),
  }
  const packs = loadPacks().filter((p) => p.id !== installed.id)
  packs.push(installed)
  save(packs)
  return installed
}

export function removePack(id: string): void {
  save(loadPacks().filter((p) => p.id !== id))
}

export function listPacks(): PluginPack[] {
  return loadPacks()
}