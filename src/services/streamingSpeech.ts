import { speakWithFishAudio, stopFishAudio } from './fishAudioService'
import { speakText, stopSpeaking } from './speechService'
import { takeSpeechChunks } from './speechChunks'
import { commonOverlap, spokenResumeIndex } from './speechProgress'

export type StreamingSpeaker = {
  /** Feed the partial answer text received so far; complete sentences are spoken. */
  update(fullText: string): void
  /** Speak whatever is left of the final answer and wait until playback ends. */
  finish(finalText?: string): Promise<void>
  stop(): void
  hasSpoken(): boolean
}

/**
 * Speaks NOVA's answer sentence by sentence while it is still streaming, so the
 * voice starts before the whole reply has arrived. A tool round or a slid text
 * window never cuts the current sentence and never repeats already spoken text.
 */
export function createStreamingSpeaker(options: {
  clean: (text: string) => string
  isMuted: () => boolean
}): StreamingSpeaker {
  const { clean, isMuted } = options

  let lastFull = ''
  let consumed = 0
  let pending = ''
  const queue: string[] = []
  const spokenChunks: string[] = []
  let spokenAnything = false
  let stopped = false
  let pumping = false
  let fishAvailable = true

  const quietAudio = () => {
    try { stopFishAudio() } catch { /* no audio to stop */ }
    try { stopSpeaking() } catch { /* no speech to stop */ }
  }

  const dropQueue = () => {
    queue.length = 0
    pending = ''
  }

  // A new answer started. Drop what has not been spoken yet, but let the sentence
  // already playing finish: a tool round must not chop the voice mid-word.
  const resetStream = () => {
    dropQueue()
    consumed = 0
    lastFull = ''
  }

  const takeReadyChunks = () => {
    const { chunks, rest } = takeSpeechChunks(pending)
    pending = rest
    queue.push(...chunks)
  }

  const pump = async () => {
    if (pumping || stopped) return
    pumping = true

    try {
      while (!stopped && queue.length) {
        if (isMuted()) {
          queue.length = 0
          break
        }

        const chunk = queue.shift() as string
        spokenAnything = true
        // Recorded before playback so the final reply never re-reads it.
        spokenChunks.push(chunk)

        if (fishAvailable) {
          try {
            await speakWithFishAudio(chunk)
            continue
          } catch (error) {
            if (stopped) return
            if (error instanceof Error && error.name === 'AbortError') return
            fishAvailable = false
          }
        }

        try { await speakText(chunk) } catch { /* device voice unavailable */ }
      }
    } finally {
      pumping = false
    }
  }

  const waitForIdle = async () => {
    while (!stopped && (pumping || queue.length)) {
      await new Promise(resolve => setTimeout(resolve, 60))
    }
  }

  return {
    update(fullText: string) {
      if (stopped || isMuted() || fullText === lastFull) return

      const cleaned = clean(fullText)
      let start: number

      if (fullText.startsWith(lastFull)) {
        start = Math.min(consumed, cleaned.length)
      } else {
        // Long answers arrive as a sliding tail window instead of an extension.
        const overlap = commonOverlap(lastFull, fullText)
        if (overlap > 0) {
          start = Math.min(overlap, cleaned.length)
        } else {
          resetStream()
          start = 0
        }
      }

      lastFull = fullText
      consumed = cleaned.length

      if (cleaned.length <= start) return
      pending += cleaned.slice(start)
      takeReadyChunks()
      void pump()
    },

    async finish(finalText?: string) {
      if (stopped) return

      if (isMuted()) {
        dropQueue()
        return
      }

      if (typeof finalText === 'string' && finalText.trim()) {
        const cleanedFinal = clean(finalText)

        if (finalText.startsWith(lastFull)) {
          // The usual case: the final reply extends what was already streamed.
          const start = Math.min(consumed, cleanedFinal.length)
          if (cleanedFinal.length > start) pending += cleanedFinal.slice(start)
        } else {
          // Truncated window or a rewritten answer: resume right after the last
          // sentence that was actually spoken instead of reading it all again.
          const resume = spokenResumeIndex(cleanedFinal, spokenChunks)
          dropQueue()
          pending = resume >= 0 ? cleanedFinal.slice(resume) : cleanedFinal
        }

        lastFull = finalText
        consumed = cleanedFinal.length
      }

      const rest = pending.trim()
      pending = ''
      takeReadyChunks()
      if (rest) queue.push(rest)

      void pump()
      await waitForIdle()
    },

    stop() {
      stopped = true
      dropQueue()
      quietAudio()
    },

    hasSpoken() {
      return spokenAnything
    },
  }
}
