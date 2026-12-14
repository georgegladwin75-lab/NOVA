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
    try {
      if (
        typeof window === 'undefined' ||
        !window.speechSynthesis ||
        typeof window.SpeechSynthesisUtterance !== 'function'
      ) {
        console.warn('Browser speech synthesis is unavailable.')
        resolve()
        return
      }

      const synthesis = window.speechSynthesis
      synthesis.cancel()

      const language = /[\u0D00-\u0D7F]/.test(text) ? 'ml-IN' : 'en-IN'
      const speech = new SpeechSynthesisUtterance(text)
      const voice = getBestVoice(language)

      if (voice) speech.voice = voice

      speech.lang = voice?.lang || language
      speech.rate = 0.92
      speech.pitch = 1.08

      speech.onstart = () => onStarted?.()
      speech.onend = () => resolve()
      speech.onerror = () => resolve()

      synthesis.speak(speech)
    } catch (error) {
      console.warn('Speech output failed:', error)
      resolve()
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
