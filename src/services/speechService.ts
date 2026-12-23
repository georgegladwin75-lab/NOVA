function getBestVoice(language: string) {
  const voices = window.speechSynthesis?.getVoices?.() || []
  const target = language.toLowerCase()

  if (target.startsWith('ml')) {
    return voices.find(v => v.lang.toLowerCase().startsWith('ml')) || null
  }

  return (
    voices.find(v => v.lang.toLowerCase() === 'en-in') ||
    voices.find(v =>
      v.lang.toLowerCase() === 'en-us' &&
      /samantha|ava|jenny|aria/i.test(v.name)
    ) ||
    voices.find(v => v.lang.toLowerCase().startsWith('en')) ||
    null
  )
}

export function speakText(text: string, onStarted?: () => void): Promise<void> {
  return new Promise(resolve => {
    let settled = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    const finish = (cancelPlayback = false) => {
      if (settled) return
      settled = true
      if (timeout) clearTimeout(timeout)
      if (cancelPlayback) {
        try { window.speechSynthesis?.cancel?.() } catch { /* speech already stopped */ }
      }
      resolve()
    }

    try {
      if (
        typeof window === 'undefined' ||
        !window.speechSynthesis ||
        typeof window.SpeechSynthesisUtterance !== 'function'
      ) {
        console.warn('Browser speech synthesis is unavailable.')
        finish()
        return
      }

      const synthesis = window.speechSynthesis
      synthesis.cancel()

      const language = /[\\u0D00-\\u0D7F]/.test(text) ? 'ml-IN' : 'en-IN'
      const speech = new SpeechSynthesisUtterance(text)
      const voice = getBestVoice(language)

      if (voice) speech.voice = voice

      speech.lang = voice?.lang || language
      speech.rate = 0.92
      speech.pitch = 1.08

      speech.onstart = () => {
        if (!settled) onStarted?.()
      }
      speech.onend = () => finish()
      speech.onerror = () => finish()

      // Some Android WebViews never deliver onend/onerror after audio focus or
      // route changes. Bound the wait so the agent can always finish its task.
      const timeoutMs = Math.min(120000, Math.max(15000, 12000 + text.length * 100))
      timeout = setTimeout(() => finish(true), timeoutMs)
      synthesis.speak(speech)
    } catch (error) {
      console.warn('Speech output failed:', error)
      finish()
    }
  })
}

export function stopSpeaking() {
  try {
    window.speechSynthesis?.cancel?.()
  } catch (error) {
    console.warn('Could not stop speech:', error)
  }
}
