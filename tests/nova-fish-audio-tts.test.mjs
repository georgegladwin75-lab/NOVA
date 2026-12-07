import assert from 'node:assert/strict'
import http from 'node:http'
import { synthesizeSpeech } from '../server/fish-audio-tts.js'

const requests = []
let connections = 0

const server = http.createServer((req, res) => {
  const parts = []
  req.on('data', (part) => parts.push(part))
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'))
    requests.push({ headers: req.headers, body })

    if (body.text === 'fail please') {
      res.statusCode = 502
      res.end('{"error":"nope"}')
      return
    }

    res.setHeader('Content-Type', 'audio/mpeg')
    res.end(Buffer.from('ID3-fake-mp3'))
  })
})
server.on('connection', () => {
  connections += 1
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${server.address().port}/v1/tts`

try {
  const first = await synthesizeSpeech({
    text: ' ഹലോ, ഇത് ഒരു പരീക്ഷണം. ',
    apiKey: 'test-key',
    voiceId: 'voice-1',
    url,
  })
  assert.equal(first.toString(), 'ID3-fake-mp3', 'the audio bytes must be returned')

  const second = await synthesizeSpeech({ text: 'രണ്ടാം വാക്യം.', apiKey: 'test-key', url })
  assert.equal(second.toString(), 'ID3-fake-mp3')

  assert.equal(requests.length, 2)
  assert.equal(requests[0].headers.authorization, 'Bearer test-key')
  assert.equal(requests[0].headers.model, 's2.1-pro-free')
  assert.equal(requests[0].body.text, 'ഹലോ, ഇത് ഒരു പരീക്ഷണം.', 'text must be trimmed')
  assert.equal(requests[0].body.format, 'mp3')
  assert.equal(requests[0].body.reference_id, 'voice-1', 'a configured voice is used')
  assert.ok(Array.isArray(requests[0].body.pronunciation_dictionary), 'pronunciations stay')
  assert.equal(requests[1].body.reference_id, undefined, 'the voice is optional')
  assert.equal(connections, 1, 'the second sentence must reuse the kept-alive connection')

  await assert.rejects(
    () => synthesizeSpeech({ text: 'fail please', apiKey: 'test-key', url }),
    /HTTP 502/
  )
} finally {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}

console.log('NOVA Fish Audio TTS tests passed.')
