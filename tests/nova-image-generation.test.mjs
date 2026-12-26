import assert from 'node:assert/strict'
import { generateNvidiaImage } from '../src/services/imageGeneration.ts'

const jpeg = new Uint8Array(160).fill(0x11)
jpeg.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46], 0)
const encoded = Buffer.from(jpeg).toString('base64')
let request
const generated = await generateNvidiaImage({
  prompt: 'A blue mountain landscape',
  apiKey: 'nvidia-test-key',
  fetchImpl: async (url, init) => {
    request = { url, init }
    return new Response(JSON.stringify({ artifacts: [{ base64: encoded }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  },
})
assert.equal(request.url, 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein')
assert.equal(request.init.headers.Authorization, 'Bearer nvidia-test-key')
assert.equal(request.init.headers.Accept, 'application/json')
const body = JSON.parse(request.init.body)
assert.equal(body.prompt, 'A blue mountain landscape')
assert.equal(body.width, 1024)
assert.equal(body.height, 1024)
assert.equal(body.steps, 16)
assert.deepEqual([...generated.bytes], [...jpeg])
assert.equal(generated.mimeType, 'image/jpeg')

await assert.rejects(
  () => generateNvidiaImage({ prompt: 'x', apiKey: '', fetchImpl: async () => { throw new Error('must not call') } }),
  /NVIDIA API key/
)
await assert.rejects(
  () => generateNvidiaImage({ prompt: 'x', apiKey: 'k', fetchImpl: async () => new Response('no', { status: 401 }) }),
  /rejected the key/
)
await assert.rejects(
  () => generateNvidiaImage({ prompt: 'x', apiKey: 'k', fetchImpl: async () => new Response('no', { status: 429 }) }),
  /rate-limited/
)
await assert.rejects(
  () => generateNvidiaImage({ prompt: 'x', apiKey: 'k', fetchImpl: async () => new Response(JSON.stringify({ artifacts: [{ base64: Buffer.from(new Uint8Array(160).fill(0x41)).toString('base64') }] }), { status: 200 }) }),
  /valid JPEG/
)
await assert.rejects(
  () => generateNvidiaImage({ prompt: 'x'.repeat(2001), apiKey: 'k' }),
  /2,000 characters/
)
console.log('NOVA NVIDIA image-generation tests passed.')
