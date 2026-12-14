import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { formatTtsTiming } from '../src/services/ttsTiming.ts'

assert.equal(
  formatTtsTiming({ stage: 'synthesized', ms: 412.6, chars: 42, bytes: 8000 }),
  '[NOVA TTS] synthesized 413ms · chars=42 · bytes=8000',
  'a synthesis line shows rounded time, text length and audio size'
)

assert.equal(
  formatTtsTiming({ stage: 'first-audio', ms: 640 }),
  '[NOVA TTS] first-audio 640ms',
  'the first audible sound is logged on its own line'
)

assert.equal(
  formatTtsTiming({ stage: 'failed', ms: -5, chars: 10, detail: 'Fish Audio HTTP 502' }),
  '[NOVA TTS] failed 0ms · chars=10 · Fish Audio HTTP 502',
  'negative time is clamped and the failure reason is kept'
)

assert.equal(
  formatTtsTiming({ stage: 'first-audio', ms: Number.NaN }),
  '[NOVA TTS] first-audio 0ms',
  'a missing measurement never prints NaN'
)

const serverSource = await readFile(new URL('../server.js', import.meta.url), 'utf8')
assert.ok(
  /\[NOVA TTS\] synthesized \$\{synthesisMs\}ms/.test(serverSource),
  'the /api/tts route logs how long Fish Audio took'
)
assert.ok(
  serverSource.includes("res.setHeader('X-NOVA-TTS-Ms', String(synthesisMs))"),
  'the /api/tts response reports its synthesis time'
)

const clientSource = await readFile(
  new URL('../src/services/fishAudioService.ts', import.meta.url),
  'utf8'
)
assert.ok(
  clientSource.includes("stage: 'synthesized'"),
  'the client logs each finished /api/tts download'
)
assert.ok(
  clientSource.includes("stage: 'first-audio'"),
  'the client logs when the first audio actually starts playing'
)
assert.ok(
  clientSource.includes('onStarted?: () => void'),
  'audio playback exposes the actual playback-start event'
)

const streamingSource = await readFile(
  new URL('../src/services/streamingSpeech.ts', import.meta.url),
  'utf8'
)
assert.ok(
  streamingSource.includes('onSpeechStart?: () => void'),
  'streaming speech exposes a first-audio callback for synchronized captions'
)
assert.ok(
  streamingSource.includes('return audioStarted'),
  'hasSpoken reports audible playback, not merely queued speech'
)

const speechSource = await readFile(
  new URL('../src/services/speechService.ts', import.meta.url),
  'utf8'
)
assert.ok(
  speechSource.includes('speech.onstart = () => onStarted?.()'),
  'browser speech fallback also reports when playback begins'
)

console.log('NOVA TTS timing tests passed.')
