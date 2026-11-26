import { apiFetch } from './api'
let currentAudio: HTMLAudioElement | null = null
let currentUrl: string | null = null
let currentController: AbortController | null = null

export function stopFishAudio() {
  currentController?.abort()
  currentController = null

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

export async function speakWithFishAudio(text: string) {
  stopFishAudio()

  const controller = new AbortController()
  currentController = controller

  try {
    const chunks = splitSpeechText(text)

    for (const chunk of chunks) {
      if (controller.signal.aborted) {
        throw new DOMException('Speech stopped', 'AbortError')
      }

      const response = await apiFetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: chunk }),
        signal: controller.signal,
      })

      if (!response.ok) {
        throw new Error(`Fish Audio HTTP ${response.status}`)
      }

      const audioBlob = await response.blob()

      if (controller.signal.aborted) {
        throw new DOMException('Speech stopped', 'AbortError')
      }

      currentUrl = URL.createObjectURL(audioBlob)
      currentAudio = new Audio(currentUrl)

      try {
        await waitForAudio(currentAudio, controller.signal)
      } finally {
        currentAudio.pause()
        currentAudio.src = ''

        if (currentUrl) {
          URL.revokeObjectURL(currentUrl)
          currentUrl = null
        }

        currentAudio = null
      }
    }
  } finally {
    if (currentController === controller) {
      currentController = null
    }
  }
}
