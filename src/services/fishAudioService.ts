import { apiFetch } from './api'

let currentAudio: HTMLAudioElement | null = null
let currentUrl: string | null = null
const inFlight = new Set<AbortController>()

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
  signal: AbortSignal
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

    audio.play().catch((error) => {
      cleanup()
      reject(error)
    })
  })
}

/** Downloads the audio for one sentence without playing it. */
export async function fetchFishAudio(
  text: string,
  signal?: AbortSignal
): Promise<Blob> {
  const { controller, release } = beginRequest(signal)

  try {
    const response = await apiFetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new Error(`Fish Audio HTTP ${response.status}`)
    }

    return await response.blob()
  } finally {
    release()
  }
}

/** Plays one downloaded sentence and resolves when it ends. */
export async function playFishAudio(
  blob: Blob,
  signal?: AbortSignal
): Promise<void> {
  const { controller, release } = beginRequest(signal)
  const url = URL.createObjectURL(blob)
  const audio = new Audio(url)

  currentUrl = url
  currentAudio = audio

  try {
    await waitForAudio(audio, controller.signal)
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
