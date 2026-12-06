export const MAX_SPEECH_CHUNK = 180
// The first piece is kept short so the first audio arrives before a long first
// sentence has finished streaming.
export const MAX_FIRST_SPEECH_CHUNK = 80

// Sentence terminators used by NOVA's spoken replies (Latin, Malayalam danda,
// and newlines). A terminator only ends a sentence when whitespace follows it,
// so decimals such as 3.14 and version numbers stay intact.
const TERMINATORS = /[.!?।\n]/

export type SpeechChunkResult = {
  chunks: string[]
  rest: string
}

/**
 * Splits streamed reply text into speakable sentences. Complete sentences are
 * returned in order; the trailing partial sentence is returned as `rest` so the
 * caller can keep accumulating it.
 */
export function takeSpeechChunks(
  pending: string,
  maxChunk = MAX_SPEECH_CHUNK,
  firstMaxChunk?: number
): SpeechChunkResult {
  const chunks: string[] = []
  let rest = pending

  while (rest) {
    let cut = -1

    for (let i = 0; i < rest.length; i++) {
      const char = rest[i]
      if (!TERMINATORS.test(char)) continue

      const next = rest[i + 1]
      if (char === '\n' || next === undefined || /\s/.test(next)) {
        cut = i + 1
        break
      }
    }

    const limit =
      chunks.length === 0 && firstMaxChunk
        ? Math.min(firstMaxChunk, maxChunk)
        : maxChunk

    if (limit < maxChunk && (cut === -1 || cut > limit) && rest.length > limit) {
      // Only the first chunk is cut before its terminator.
      const head = rest.slice(0, limit)
      const lastBreak = Math.max(
        head.lastIndexOf(' '),
        head.lastIndexOf(','),
        head.lastIndexOf(';'),
        head.lastIndexOf('—')
      )
      cut = lastBreak > limit * 0.5 ? lastBreak + 1 : limit
    } else if (cut === -1 && rest.length > maxChunk) {
      const head = rest.slice(0, maxChunk)
      const lastBreak = Math.max(
        head.lastIndexOf(' '),
        head.lastIndexOf(','),
        head.lastIndexOf(';'),
        head.lastIndexOf('—')
      )
      cut = lastBreak > maxChunk * 0.5 ? lastBreak + 1 : maxChunk
    }

    if (cut === -1) break

    const chunk = rest.slice(0, cut).trim()
    rest = rest.slice(cut)
    if (chunk) chunks.push(chunk)
  }

  return { chunks, rest }
}
