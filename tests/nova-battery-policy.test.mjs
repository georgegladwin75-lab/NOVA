import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
const mainActivity = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/MainActivity.java', import.meta.url), 'utf8')
const wakeService = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaWakeWordService.java', import.meta.url), 'utf8')

assert.match(app, /Wake-word listening is intentionally disabled/)
assert.doesNotMatch(app, /startWakeWord\s*\(/, 'The app must not start continuous wake-word listening automatically')
assert.doesNotMatch(app, /addWakeWordListener\s*\(/, 'The app must not subscribe to wake-word detections when the feature is disabled')
assert.match(app, /TAP TO TALK/, 'Tap-to-talk remains the normal voice interaction')
assert.match(mainActivity, /registerPlugin\(NovaWakeWordPlugin\.class\)/, 'The native plugin remains dormant and available for a future explicit opt-in')
assert.match(wakeService, /stopEngine\(\)/, 'The native service retains its shutdown path')
console.log('NOVA battery policy regression tests passed.')
