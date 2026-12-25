import { Capacitor } from '@capacitor/core'
import { SpeechRecognition } from '@capacitor-community/speech-recognition'
import { selectSpeechTranscript } from './voiceTranscript'

function listenInBrowser(language: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const browser = window as any
    const Recognition =
      browser.SpeechRecognition || browser.webkitSpeechRecognition

    if (!Recognition) {
      reject(new Error('Voice recognition is not supported.'))
      return
    }

    const recognition = new Recognition()
    recognition.lang = language
    recognition.continuous = false
    recognition.interimResults = false
    let settled = false
    const finish = (error?: Error, transcript?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      recognition.onresult = null
      recognition.onerror = null
      recognition.onend = null
      try { recognition.stop() } catch {}
      if (error) reject(error)
      else if (transcript) resolve(transcript)
      else reject(new Error('No speech was recognised.'))
    }
    const timer = setTimeout(
      () => finish(new Error('Voice recognition timed out. Please try again.')),
      20000,
    )

    recognition.onresult = (event: any) => {
      const alternatives = event.results?.[0]
      const result = selectSpeechTranscript(
        alternatives ? Array.from(alternatives, (item: any) => item.transcript) : [],
        language,
      )
      finish(undefined, result)
    }

    recognition.onerror = (event: any) => {
      finish(new Error(event.error || 'Voice recognition failed.'))
    }
    recognition.onend = () => {
      if (!settled) finish()
    }

    try {
      recognition.start()
    } catch (error) {
      finish(error instanceof Error ? error : new Error('Voice recognition could not start.'))
    }
  })
}

export async function listenOnce(language = 'en-IN'): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const availability = await SpeechRecognition.available()

    if (!availability.available) {
      throw new Error('Speech recognition is unavailable on this device.')
    }

    let permission = await SpeechRecognition.checkPermissions()

    if (permission.speechRecognition !== 'granted') {
      permission = await SpeechRecognition.requestPermissions()
    }

    if (permission.speechRecognition !== 'granted') {
      throw new Error('Speech recognition permission was not granted.')
    }

    const result = await SpeechRecognition.start({
      language,
      maxResults: 5,
      partialResults: false,
      popup: false,
    })

    const spoken = selectSpeechTranscript(result.matches, language)

    if (!spoken) {
      throw new Error('No speech was recognised. Please try again.')
    }

    return spoken
  }

  return listenInBrowser(language)
}

// Experimental Android live speech recognition.
export async function listenNativeLive(
  language = 'en-IN',
  onPartial?: (text: string) => void,
): Promise<string> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Native live recognition requires the Android app.')
  }

  const availability = await SpeechRecognition.available()

  if (!availability.available) {
    throw new Error('Native speech recognition is unavailable.')
  }

  let permission = await SpeechRecognition.checkPermissions()

  if (permission.speechRecognition !== 'granted') {
    permission = await SpeechRecognition.requestPermissions()
  }

  if (permission.speechRecognition !== 'granted') {
    throw new Error('Speech recognition permission was not granted.')
  }

  return new Promise((resolve, reject) => {
    let latestText = ''
    let settled = false
    let unexpectedStop = false
    let consecutiveNotListening = 0
    let stopEventReceived = false

    let finishTimer: ReturnType<typeof setTimeout> | undefined
    let hardTimer: ReturnType<typeof setTimeout> | undefined
    let pollTimer: ReturnType<typeof setTimeout> | undefined

    let partialHandle: { remove: () => Promise<void> } | undefined
    let stateHandle: { remove: () => Promise<void> } | undefined

    const cleanup = () => {
      if (finishTimer) clearTimeout(finishTimer)
      if (hardTimer) clearTimeout(hardTimer)
      if (pollTimer) clearTimeout(pollTimer)

      void Promise.all([
        partialHandle?.remove(),
        stateHandle?.remove(),
      ]).catch(() => {})
    }

    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      cleanup()

      if (error) {
        reject(error)
      } else if (latestText) {
        resolve(latestText)
      } else {
        reject(
          new Error(
            unexpectedStop
              ? 'Voice recognition stopped unexpectedly. Please try again.'
              : 'No speech was recognised. Please try again.',
          ),
        )
      }
    }

    const scheduleFinish = () => {
      if (settled) return

      if (finishTimer) clearTimeout(finishTimer)

      // Allow Android time to deliver its final transcript.
      finishTimer = setTimeout(() => finish(), 800)
    }

    const pollListening = async () => {
      if (settled || stopEventReceived) return

      try {
        const state = await SpeechRecognition.isListening()

        if (state.listening) {
          consecutiveNotListening = 0
        } else {
          consecutiveNotListening += 1

          // Android errors may stop recognition without a stopped event.
          if (consecutiveNotListening >= 2) {
            unexpectedStop = true
            scheduleFinish()
            return
          }
        }
      } catch {
        // Ignore temporary status-check errors.
      }

      if (!settled && !stopEventReceived) {
        pollTimer = setTimeout(() => {
          void pollListening()
        }, 400)
      }
    }

    const startRecognition = async () => {
      try {
        partialHandle = await SpeechRecognition.addListener(
          'partialResults',
          (event) => {
            const text = selectSpeechTranscript(event.matches, language)

            if (text) {
              latestText = text
              onPartial?.(text)
            }
          },
        )

        stateHandle = await SpeechRecognition.addListener(
          'listeningState',
          (event) => {
            if (event.status === 'stopped') {
              stopEventReceived = true

              if (pollTimer) clearTimeout(pollTimer)

              scheduleFinish()
            }
          },
        )

        hardTimer = setTimeout(() => {
          void SpeechRecognition.stop().catch(() => {})
          finish(new Error('Voice recognition timed out. Please try again.'))
        }, 20000)

        await SpeechRecognition.start({
          language,
          maxResults: 5,
          partialResults: true,
          popup: false,
        })

        pollTimer = setTimeout(() => {
          void pollListening()
        }, 400)
      } catch (error) {
        finish(
          error instanceof Error
            ? error
            : new Error('Native voice recognition failed.'),
        )
      }
    }

    void startRecognition()
  })
}
