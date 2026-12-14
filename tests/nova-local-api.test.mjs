import assert from 'node:assert/strict'
import { localRoute } from '../src/core/localApi.ts'

const calls = []

function makeDeps({ fish = '', tavily = '', voice = '', reply } = {}) {
  return {
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return reply(url, init)
    },
    keys: { fish, tavily, voice },
    now: () => 1000,
  }
}

const audioReply = async () =>
  new Response(new Uint8Array([73, 68, 51, 1, 2, 3]), {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg' },
  })

// TTS runs on the phone with the device key.
{
  calls.length = 0
  const reply = await localRoute(
    '/api/tts',
    { text: ' ഹലോ, ഇത് ഒരു പരീക്ഷണം. ' },
    makeDeps({ fish: 'fish-key', voice: 'voice-1', reply: audioReply })
  )

  assert.equal(reply.status, 200)
  assert.equal(reply.contentType, 'audio/mpeg')
  assert.equal(reply.bytes.length, 6, 'the audio bytes are handed back to the player')
  assert.equal(calls[0].url, 'https://api.fish.audio/v1/tts')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer fish-key')
  assert.equal(calls[0].init.headers.model, 's2.1-pro-free')
  const body = JSON.parse(calls[0].init.body)
  assert.equal(body.text, 'ഹലോ, ഇത് ഒരു പരീക്ഷണം.')
  assert.equal(body.format, 'mp3')
  assert.equal(body.reference_id, 'voice-1')
  assert.ok(Array.isArray(body.pronunciation_dictionary), 'the pronunciation fixes stay')
}

// Without a key the app says so instead of calling anybody.
{
  const reply = await localRoute('/api/tts', { text: 'hi' }, makeDeps({}))
  assert.equal(reply.status, 503)
}

// Bad text is rejected before any provider call.
{
  calls.length = 0
  const reply = await localRoute('/api/tts', { text: 'x'.repeat(1501) }, makeDeps({ fish: 'k', reply: audioReply }))
  assert.equal(reply.status, 400)
  assert.equal(calls.length, 0)
}

// A refused Fish Audio key becomes a configuration error, not a hard failure.
{
  const reply = await localRoute(
    '/api/tts',
    { text: 'hi' },
    makeDeps({ fish: 'k', reply: async () => new Response('nope', { status: 401 }) })
  )
  assert.equal(reply.status, 503)
}

// Search maps Tavily results and drops anything malformed.
{
  calls.length = 0
  const reply = await localRoute(
    '/api/search',
    { query: 'nova ai' },
    makeDeps({
      tavily: 'tvly-key',
      reply: async () =>
        new Response(
          JSON.stringify({
            results: [
              { title: 'One', url: 'https://example.com/1', content: 'first' },
              { title: 'Bad', url: 42, content: 'dropped' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    })
  )

  assert.equal(reply.status, 200)
  assert.equal(reply.json.results.length, 1)
  assert.equal(reply.json.results[0].url, 'https://example.com/1')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tvly-key')
}

// Without a search key the caller gets 503, like the server did.
{
  const reply = await localRoute('/api/search', { query: 'nova ai' }, makeDeps({}))
  assert.equal(reply.status, 503)
}

// Agent orchestration and consequential approvals must always use the authenticated server.
{
  assert.equal(await localRoute('/api/agent', { messages: [{ role: 'user', content: 'hello' }] }, makeDeps({})), null)
  assert.equal(await localRoute('/api/approve', { id: 'draft', approvalToken: 'token' }, makeDeps({})), null)
  assert.equal(await localRoute('/api/phone-action/authorize', { id: 'action', kind: 'alarm' }, makeDeps({})), null)
}

// Routes the app does not own fall through to the server.
{
  assert.equal(await localRoute('/api/weather', {}, makeDeps({})), null)
  assert.equal(await localRoute('/api/google/status', {}, makeDeps({})), null)
}

// Status answers locally so the app can tell it is running on its own.
{
  const reply = await localRoute('/api/status', {}, makeDeps({}))
  assert.equal(reply.status, 200)
  assert.equal(reply.json.core, 'in-app')
  assert.equal(reply.json.online, false)
  assert.equal(reply.json.serverConfigured, false)
}

console.log('NOVA in-app core tests passed.')
