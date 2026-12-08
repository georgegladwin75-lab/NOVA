// Minimal on-device personal knowledge base. Entries live in localStorage and
// are searched locally with a simple term-frequency score.

export type KBEntry = {
  id: string
  title: string
  text: string
  createdAt: number
}

const KEY = 'nova-kb'

export function loadEntries(): KBEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter((e) => e && typeof e.id === 'string' && typeof e.text === 'string')
  } catch {
    return []
  }
}

function save(entries: KBEntry[]): void {
  localStorage.setItem(KEY, JSON.stringify(entries.slice(-500)))
}

export function addEntry(title: string, text: string): KBEntry {
  const entry: KBEntry = {
    id: `kb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: title.trim() || 'Untitled',
    text,
    createdAt: Date.now(),
  }
  const entries = loadEntries()
  entries.push(entry)
  save(entries)
  return entry
}

export function deleteEntry(id: string): void {
  save(loadEntries().filter((e) => e.id !== id))
}

function terms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u0d00-\u0d7f]+/i)
    .filter((t) => t.length > 1)
}

export function searchKB(query: string, limit = 5): Array<KBEntry & { score: number; snippet: string }> {
  const q = terms(query)
  if (!q.length) return []
  const scored = loadEntries().map((entry) => {
    const haystack = terms(`${entry.title} ${entry.text}`)
    const counts = new Map<string, number>()
    for (const term of haystack) counts.set(term, (counts.get(term) || 0) + 1)
    let score = 0
    for (const term of q) score += counts.get(term) || 0
    const lower = entry.text.toLowerCase()
    const index = lower.indexOf(q[0])
    const start = Math.max(0, index - 60)
    const snippet = index < 0 ? entry.text.slice(0, 160) : entry.text.slice(start, start + 200)
    return { ...entry, score, snippet }
  })
  return scored
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}