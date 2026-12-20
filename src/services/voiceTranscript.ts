/**
 * Pick the best transcript returned by Android/browser speech recognition.
 *
 * Android can return several hypotheses. When Malayalam is selected, prefer a
 * candidate that actually contains Malayalam script; otherwise preserve the
 * recognizer's confidence order rather than guessing at a translation.
 */
export function selectSpeechTranscript(
  matches: unknown,
  language: string,
): string {
  if (!Array.isArray(matches)) return ''

  const candidates = matches
    .filter((value): value is string => typeof value === 'string')
    .map(value => value.trim())
    .filter(Boolean)

  if (!candidates.length) return ''

  if (language === 'ml-IN') {
    const malayalamCandidate = candidates.find(value => /[\u0D00-\u0D7F]/.test(value))
    if (malayalamCandidate) return malayalamCandidate
  }

  return candidates[0]
}
