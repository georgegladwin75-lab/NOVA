import http from 'node:http'
import https from 'node:https'

const DEFAULT_TTS_URL = 'https://api.fish.audio/v1/tts'
const REQUEST_TIMEOUT_MS = 20000

// NOVA speaks one sentence at a time, so the Fish Audio connection is reused
// instead of paying a TLS handshake for every sentence.
const agents = {
  'http:': new http.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 8 }),
  'https:': new https.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 8 }),
}

export function fishAudioUrl() {
  return process.env.FISH_AUDIO_API_URL || DEFAULT_TTS_URL
}

function speechBody(text, voiceId) {
  const body = {
    text: text.trim(),
    format: 'mp3',
    pronunciation_dictionary: [
      {
        items: [
          { key: 'യോജിക്കുന്നു', value: 'Yojikunnu', type: 'alias' },
          { key: 'ശ്രദ്ധയിൽ', value: 'shradhayill', type: 'alias' },
          { key: 'മനസ്സിലാവും', value: 'manassilavum', type: 'alias' }
        ]
      }
    ]
  }

  if (voiceId) body.reference_id = voiceId

  return body
}

/**
 * Asks Fish Audio for the spoken audio of one piece of text and resolves with
 * the mp3 bytes. A non-2xx answer rejects with `status` set to the HTTP code.
 */
export function synthesizeSpeech({ text, apiKey, voiceId, url, timeoutMs = REQUEST_TIMEOUT_MS }) {
  const target = new URL(url || fishAudioUrl())
  const transport = target.protocol === 'https:' ? https : http
  const payload = Buffer.from(JSON.stringify(speechBody(text, voiceId)))

  return new Promise((resolve, reject) => {
    const request = transport.request(
      target,
      {
        method: 'POST',
        agent: agents[target.protocol],
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': payload.length,
          model: 's2.1-pro-free'
        }
      },
      (response) => {
        const parts = []
        response.on('data', (part) => parts.push(part))
        response.on('end', () => {
          const audio = Buffer.concat(parts)
          if (response.statusCode < 200 || response.statusCode >= 300) {
            const error = new Error(`Fish Audio HTTP ${response.statusCode}`)
            error.status = response.statusCode
            reject(error)
            return
          }
          resolve(audio)
        })
        response.on('error', reject)
      }
    )

    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error('Fish Audio request timed out'))
    })
    request.on('error', reject)
    request.end(payload)
  })
}
