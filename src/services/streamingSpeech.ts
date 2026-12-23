import { endSpeechTiming, fetchFishAudio, playFishAudio, stopFishAudio } from './fishAudioService'
import { speakText, stopSpeaking } from './speechService'
import { MAX_FIRST_SPEECH_CHUNK, MAX_SPEECH_CHUNK, takeSpeechChunks } from './speechChunks'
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
  language?: string
  onSpeechStart?: () => void
}): StreamingSpeaker {
  const { clean, isMuted, language, onSpeechStart } = options

  let lastFull = ''
  let consumed = 0
  let pending = ''
  const queue: string[] = []
  const spokenChunks: string[] = []
  let spokenAnything = false
  let audioStarted = false
  const notifySpeechStart = () => {
    if (audioStarted) return
    audioStarted = true
    onSpeechStart?.()
  }
  let stopped = false
  let pumping = false
  let fishAvailable = true
  // The next sentence's audio is downloaded while the current one plays, so the
  // voice does not wait for a round trip between sentences.
  let prefetch: { text: string; blob: Promise<Blob>; abort: AbortController } | null = null

  const quietAudio = () => {
    try { stopFishAudio() } catch { /* no audio to stop */ }
    try { stopSpeaking() } catch { /* no speech to stop */ }
  }

  const cancelPrefetch = () => {
    prefetch?.abort.abort()
    prefetch = null
  }

  const prefetchNext = () => {
    const next = queue[0]
    if (!fishAvailable || !next || stopped || isMuted()) return
    if (prefetch?.text === next) return

    cancelPrefetch()
    const abort = new AbortController()
    const blob = fetchFishAudio(next, abort.signal, language)
    // A failed download surfaces when its sentence is awaited.
    blob.catch(() => undefined)
    prefetch = { text: next, blob, abort }
  }

  const dropQueue = () => {
    cancelPrefetch()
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
    // Keep the first spoken piece short so audio starts quickly.
    const firstLimit =
      !spokenAnything && !queue.length ? MAX_FIRST_SPEECH_CHUNK : undefined
    const { chunks, rest } = takeSpeechChunks(pending, MAX_SPEECH_CHUNK, firstLimit)
    pending = rest
    queue.push(...chunks)
  }

  const pump = async () => {
    if (pumping || stopped) return
    pumping = true

    try {
      while (!stopped && queue.length) {
        if (isMuted()) {
          cancelPrefetch()
          queue.length = 0
          break
        }

        prefetchNext()
        const chunk = queue.shift() as string
        const ready = prefetch?.text === chunk ? prefetch.blob : null
        if (prefetch?.text === chunk) prefetch = null
        // Download the sentence after this one while this one is speaking.
        prefetchNext()

        spokenAnything = true
        // Recorded before playback so the final reply never re-reads it.
        spokenChunks.push(chunk)

        if (fishAvailable) {
          try {
            await playFishAudio(await (ready ?? fetchFishAudio(chunk, undefined, language)), undefined, notifySpeechStart)
            continue
          } catch (error) {
            if (stopped) return
            if (error instanceof Error && error.name === 'AbortError') return
            fishAvailable = false
            cancelPrefetch()
          }
        }

        try { await speakText(chunk, notifySpeechStart) } catch { /* device voice unavailable */ }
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
        endSpeechTiming()
        return
      }

      if (typeof finalText === 'string' && finalText.trim()) {
        const cleanedFinal = clean(finalText)
        // Speak only what has not been heard yet. Looking up the last spoken
        // sentence also survives a sliding window or a differently cleaned reply.
        const resume = spokenAnything ? spokenResumeIndex(cleanedFinal, spokenChunks) : -1

        // The final reply supersedes the buffered partial answer.
        dropQueue()
        pending = resume >= 0 ? cleanedFinal.slice(resume) : cleanedFinal
      }

      takeReadyChunks()
      const tail = pending.trim()
      pending = ''
      if (tail) queue.push(tail)

      void pump()
      await waitForIdle()
      endSpeechTiming()
    },

    stop() {
      stopped = true
      dropQueue()
      quietAudio()
      endSpeechTiming()
    },

    hasSpoken() {
      return audioStarted
    },
  }
}
