import { apiFetch } from './api'
import { logTtsTiming } from './ttsTiming'

let currentAudio: HTMLAudioElement | null = null
let currentUrl: string | null = null
const inFlight = new Set<AbortController>()

// Latency instrumentation for phone tests: the clock starts when a reply asks
// for its first audio and stops once sound is actually audible.
let speechStartedAt: number | null = null
let firstAudioLogged = false

export function beginSpeechTiming() {
  speechStartedAt = Date.now()
  firstAudioLogged = false
}

export function endSpeechTiming() {
  speechStartedAt = null
  firstAudioLogged = false
}

/** Tracks a request so stopFishAudio() can cancel it, optionally following an outer signal. */
function beginRequest(signal?: AbortSignal) {
  const controller = new AbortController()
  inFlight.add(controller)

  const forwardAbort = () => controller.abort()
  signal?.addEventListener('abort', forwardAbort, { once: true })
  if (signal?.aborted) controller.abort()

  const release = () => {
    signal?.removeEventListener('abort', forwardAbort)
    inFlight.delete(controller)
  }

  return { controller, release }
}

export function stopFishAudio() {
  for (const controller of inFlight) controller.abort()
  inFlight.clear()
  endSpeechTiming()

  if (currentAudio) {
    currentAudio.pause()
    currentAudio.src = ''
    currentAudio = null
  }

  if (currentUrl) {
    URL.revokeObjectURL(currentUrl)
    currentUrl = null
  }
}

function splitSpeechText(text: string, maxLength = 1200): string[] {
  const chunks: string[] = []
  let remaining = text.trim()

  while (remaining.length > maxLength) {
    let splitAt = remaining.lastIndexOf(' ', maxLength)

    const sentenceEnd = Math.max(
      remaining.lastIndexOf('. ', maxLength),
      remaining.lastIndexOf('? ', maxLength),
      remaining.lastIndexOf('! ', maxLength)
    )

    if (sentenceEnd > maxLength * 0.6) {
      splitAt = sentenceEnd + 1
    }

    if (splitAt <= 0) splitAt = maxLength

    chunks.push(remaining.slice(0, splitAt).trim())
    remaining = remaining.slice(splitAt).trim()
  }

  if (remaining) chunks.push(remaining)

  return chunks
}

function waitForAudio(
  audio: HTMLAudioElement,
  signal: AbortSignal,
  onPlayed?: () => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      audio.removeEventListener('ended', onEnded)
      audio.removeEventListener('error', onError)
      signal.removeEventListener('abort', onAbort)
    }

    const onEnded = () => {
      cleanup()
      resolve()
    }

    const onError = () => {
      cleanup()
      reject(new Error('Fish Audio playback failed'))
    }

    const onAbort = () => {
      cleanup()
      reject(new DOMException('Speech stopped', 'AbortError'))
    }

    audio.addEventListener('ended', onEnded)
    audio.addEventListener('error', onError)
    signal.addEventListener('abort', onAbort, { once: true })

    if (signal.aborted) {
      onAbort()
      return
    }

    audio.play().then(
      () => onPlayed?.(),
      (error) => {
        cleanup()
        reject(error)
      }
    )
  })
}

/** Downloads the audio for one sentence without playing it. */
export async function fetchFishAudio(
  text: string,
  signal?: AbortSignal,
  language?: string
): Promise<Blob> {
  const { controller, release } = beginRequest(signal)
  const startedAt = Date.now()

  if (speechStartedAt === null) beginSpeechTiming()

  try {
    const response = await apiFetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language }),
      signal: controller.signal,
    })

    if (!response.ok) {
      let message = `Fish Audio request failed (HTTP ${response.status}).`
      try {
        const payload = await response.json() as { error?: unknown }
        if (typeof payload.error === 'string' && payload.error.trim()) message = payload.error
      } catch {
        // Keep the safe status-based message when the response is not JSON.
      }
      throw new Error(message)
    }

    const blob = await response.blob()
    logTtsTiming({
      stage: 'synthesized',
      ms: Date.now() - startedAt,
      chars: text.length,
      bytes: blob.size,
    })

    return blob
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError'
    if (!aborted) {
      logTtsTiming({
        stage: 'failed',
        ms: Date.now() - startedAt,
        chars: text.length,
        detail: error instanceof Error ? error.message : 'unknown error',
      })
    }
    throw error
  } finally {
    release()
  }
}

/** Plays one downloaded sentence and resolves when it ends. */
export async function playFishAudio(
  blob: Blob,
  signal?: AbortSignal,
  onStarted?: () => void
): Promise<void> {
  const { controller, release } = beginRequest(signal)
  const url = URL.createObjectURL(blob)
  const audio = new Audio(url)

  currentUrl = url
  currentAudio = audio

  const onFirstPlayback = () => {
    if (firstAudioLogged || speechStartedAt === null) return
    firstAudioLogged = true
    logTtsTiming({ stage: 'first-audio', ms: Date.now() - speechStartedAt })
  }

  try {
    await waitForAudio(audio, controller.signal, () => {
      onFirstPlayback()
      onStarted?.()
    })
  } finally {
    audio.pause()
    audio.src = ''

    if (currentAudio === audio) currentAudio = null
    if (currentUrl === url) currentUrl = null
    URL.revokeObjectURL(url)
    release()
  }
}

export async function speakWithFishAudio(text: string) {
  stopFishAudio()
  beginSpeechTiming()

  const { controller, release } = beginRequest()

  try {
    for (const chunk of splitSpeechText(text)) {
      if (controller.signal.aborted) {
        throw new DOMException('Speech stopped', 'AbortError')
      }

      const blob = await fetchFishAudio(chunk, controller.signal)
      await playFishAudio(blob, controller.signal)
    }
  } finally {
    release()
  }
}
