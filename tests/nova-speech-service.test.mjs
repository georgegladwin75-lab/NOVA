import assert from 'node:assert/strict'
import { speakText } from '../src/services/speechService.ts'

const originalWindow = globalThis.window
const originalUtterance = globalThis.SpeechSynthesisUtterance
const originalSetTimeout = globalThis.setTimeout
let spoken
let cancelCount = 0

class MockUtterance {
  constructor(text) { this.text = text }
}

globalThis.SpeechSynthesisUtterance = MockUtterance

try {
  globalThis.window = {
    SpeechSynthesisUtterance: MockUtterance,
    speechSynthesis: {
      getVoices: () => [],
      cancel: () => { cancelCount += 1 },
      speak: (utterance) => {
        spoken = utterance
        queueMicrotask(() => utterance.onstart?.())
        queueMicrotask(() => utterance.onend?.())
      },
    },
  }

  let started = false
  await speakText('Hello NOVA', () => { started = true })
  assert.equal(spoken.text, 'Hello NOVA')
  assert.equal(started, true, 'the start callback fires when playback starts')

  globalThis.window.speechSynthesis.speak = (utterance) => {
    spoken = utterance
    queueMicrotask(() => utterance.onerror?.())
  }
  await speakText('A speech engine error')
  assert.equal(spoken.text, 'A speech engine error', 'speech errors settle the playback promise')

  // Simulate an Android WebView that never emits onend or onerror.
  globalThis.window.speechSynthesis.speak = (utterance) => { spoken = utterance }
  globalThis.setTimeout = (callback, _delay, ...args) => originalSetTimeout(callback, 0, ...args)
  const beforeTimeout = cancelCount
  await speakText('Playback that never completes')
  assert.equal(spoken.text, 'Playback that never completes')
  assert.ok(cancelCount > beforeTimeout, 'the timeout cancels stalled speech synthesis')
} finally {
  globalThis.setTimeout = originalSetTimeout
  if (originalWindow === undefined) delete globalThis.window
  else globalThis.window = originalWindow
  if (originalUtterance === undefined) delete globalThis.SpeechSynthesisUtterance
  else globalThis.SpeechSynthesisUtterance = originalUtterance
}

console.log('NOVA speech service tests passed.')
