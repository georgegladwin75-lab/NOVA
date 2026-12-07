// Lightweight on-device related-memory search.
// Uses TF-IDF vectors and cosine similarity to surface memories that are
// related to the query, not only exact word matches.

export type SearchVector = Map<string, number>

export function tokenizeMemory(text: string): string[] {
  return (text.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [])
}

function termFrequency(tokens: string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const token of tokens) counts.set(token, (counts.get(token) || 0) + 1)
  const total = tokens.length || 1
  const tf = new Map<string, number>()
  for (const [token, count] of counts) tf.set(token, count / total)
  return tf
}

export function buildIdf(documents: string[][]): Map<string, number> {
  const df = new Map<string, number>()
  const n = documents.length || 1
  for (const doc of documents) {
    for (const token of new Set(doc)) {
      df.set(token, (df.get(token) || 0) + 1)
    }
  }
  const idf = new Map<string, number>()
  for (const [token, count] of df) {
    idf.set(token, Math.log((n + 1) / (count + 1)) + 1)
  }
  return idf
}

export function toVector(tokens: string[], idf: Map<string, number>): SearchVector {
  const tf = termFrequency(tokens)
  const vector = new Map<string, number>()
  for (const [token, value] of tf) {
    const weight = idf.get(token)
    if (weight) vector.set(token, value * weight)
  }
  return vector
}

export function cosineSimilarity(a: SearchVector, b: SearchVector): number {
  let dot = 0
  let magA = 0
  let magB = 0
  for (const [token, value] of a) {
    magA += value * value
    const other = b.get(token)
    if (other) dot += value * other
  }
  for (const value of b.values()) magB += value * value
  if (magA === 0 || magB === 0) return 0
  return dot / (Math.sqrt(magA) * Math.sqrt(magB))
}

export function rankMemoriesRelated<T extends { content: string }>(
  items: T[],
  query: string,
  limit = 8
): T[] {
  if (!Array.isArray(items) || items.length === 0) return []
  if (!Number.isFinite(limit) || limit <= 0) return []
  const boundedLimit = Math.min(50, Math.floor(limit))
  const queryTokens = tokenizeMemory(query)
  if (queryTokens.length === 0) {
    return [...items]
      .sort((a: any, b: any) =>
        Number(b?.pinned) - Number(a?.pinned) ||
        Number(b?.importance === 'important') - Number(a?.importance === 'important') ||
        (b?.createdAt || 0) - (a?.createdAt || 0))
      .slice(0, boundedLimit)
  }
  const docs = items.map((item) => tokenizeMemory(item.content))
  const idf = buildIdf([...docs, queryTokens])
  const queryVector = toVector(queryTokens, idf)
  const scored = items.map((item, index) => ({
    item,
    score: cosineSimilarity(queryVector, toVector(docs[index], idf)),
  }))
  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, boundedLimit)
    .map((entry) => entry.item)
}