// Streamed partial text is a sliding window: the server keeps only the tail of a
// long answer. These helpers let the speaker recognise that a new window is a
// continuation instead of a new answer, and find where speech should resume.

export const MIN_STREAM_OVERLAP = 40

/**
 * Returns how many leading characters of `next` repeat the end of `previous`.
 * Sliding windows produce a long overlap; an unrelated new answer produces none.
 */
export function commonOverlap(
  previous: string,
  next: string,
  minOverlap = MIN_STREAM_OVERLAP
): number {
  if (!previous || !next) return 0

  const limit = Math.min(previous.length, next.length)

  for (let size = limit; size >= minOverlap; size--) {
    if (next.startsWith(previous.slice(previous.length - size))) return size
  }

  return 0
}

/**
 * Index in the final reply just after the last sentence that was already spoken,
 * or -1 when none of the spoken text can be found (so nothing is skipped).
 */
export function spokenResumeIndex(
  cleanedFinal: string,
  spokenChunks: string[]
): number {
  for (let i = spokenChunks.length - 1; i >= 0; i--) {
    const chunk = spokenChunks[i]
    if (!chunk) continue

    const index = cleanedFinal.lastIndexOf(chunk)
    if (index >= 0) return index + chunk.length
  }

  return -1
}
