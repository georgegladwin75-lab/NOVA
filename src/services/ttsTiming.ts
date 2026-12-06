export type TtsTimingStage = 'synthesized' | 'first-audio' | 'failed'

export interface TtsTimingEvent {
  stage: TtsTimingStage
  ms: number
  chars?: number
  bytes?: number
  detail?: string
}

/** One readable line per TTS timing event, so phone logs can be lined up. */
export function formatTtsTiming(event: TtsTimingEvent): string {
  const safeMs = Number.isFinite(event.ms) ? Math.max(0, Math.round(event.ms)) : 0
  const parts = [`[NOVA TTS] ${event.stage} ${safeMs}ms`]

  if (typeof event.chars === 'number') parts.push(`chars=${event.chars}`)
  if (typeof event.bytes === 'number') parts.push(`bytes=${event.bytes}`)
  if (event.detail) parts.push(event.detail)

  return parts.join(' · ')
}

export function logTtsTiming(event: TtsTimingEvent): void {
  console.info(formatTtsTiming(event))
}
