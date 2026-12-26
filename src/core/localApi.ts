import { getDeviceKeys } from './deviceKeys.ts'
import { cancelChatTask, cancelDraft, chatTaskPayload, draftHandoff, getChatTask, startChatTask } from './inAppAgent.ts'
import { logTtsTiming } from '../services/ttsTiming.ts'
import { listLocalDraftHistory } from './localDraftHistory.ts'
import { authorizePhoneAction, advancePhoneAction, listPhoneActionHistory } from './phoneActionHistory.ts'

/**
 * The part of the NOVA server that now runs inside the app.
 *
 * Provider calls run directly from the WebView using keys configured in NOVA.
 * This module never contacts a NOVA backend server. Unsupported routes return
 * an explicit 501 response so missing features cannot silently fall through.
 */
export type LocalReply = {
  status: number
  json?: unknown
  bytes?: Uint8Array<ArrayBuffer>
  contentType?: string
}

export type LocalDeps = {
  fetchImpl: typeof fetch
  keys: { fish: string; tavily: string; voice: string; groq: string; nvidia?: string }
  now: () => number
}

const FISH_TTS_URL = 'https://api.fish.audio/v1/tts'
const FISH_TTS_MODEL = 's2.1-pro-free'
const TAVILY_SEARCH_URL = 'https://api.tavily.com/search'
const MAX_SPEECH_CHARS = 1500

// NOVA speaks Malayalam, so the words Fish Audio mispronounces are corrected the
// same way the server did.
const PRONUNCIATIONS = [
  { key: 'യോജിക്കുന്നു', value: 'Yojikunnu', type: 'alias' },
  { key: 'ശ്രദ്ധയിൽ', value: 'shradhayill', type: 'alias' },
  { key: 'മനസ്സിലാവും', value: 'manassilavum', type: 'alias' },
]

function json(status: number, body: unknown): LocalReply {
  return { status, json: body }
}

async function synthesize({
  text,
  key,
  voice,
  fetchImpl,
  now,
}: {
  text: string
  key: string
  voice: string
  fetchImpl: typeof fetch
  now: () => number
}): Promise<LocalReply> {
  const startedAt = now()
  const body: Record<string, unknown> = {
    text: text.trim(),
    format: 'wav',
    pronunciation_dictionary: [{ items: PRONUNCIATIONS }],
  }
  if (voice) body.reference_id = voice

  try {
    const response = await fetchImpl(FISH_TTS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        model: FISH_TTS_MODEL,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    })

    if (!response.ok) {
      logTtsTiming({
        stage: 'failed',
        ms: now() - startedAt,
        chars: text.length,
        detail: `Fish Audio HTTP ${response.status}`,
      })
      if (response.status === 401 || response.status === 403) {
        return json(401, { error: 'Fish Audio rejected the API key. Check that the key is correct and active.', code: 'FISH_AUTH_FAILED' })
      }
      if (response.status === 429) {
        return json(429, { error: 'Fish Audio rate limit reached. Wait a little and try again.', code: 'FISH_RATE_LIMITED' })
      }
      if (response.status >= 500) {
        return json(502, { error: 'Fish Audio is temporarily unavailable. Try again later.', code: 'FISH_PROVIDER_UNAVAILABLE' })
      }
      return json(502, { error: 'Fish Audio rejected this speech request. Check the voice ID and request settings.', code: 'FISH_REQUEST_REJECTED' })
    }

    const bytes = new Uint8Array(await response.arrayBuffer())
    // Fish Audio must return a real RIFF/WAVE container. Do not pass JSON,
    // HTML, or an unexpected codec payload to Android's media decoder.
    const isWave =
      bytes.length >= 44 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 &&
      bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x41 &&
      bytes[10] === 0x56 && bytes[11] === 0x45
    if (!isWave) {
      logTtsTiming({
        stage: 'failed',
        ms: now() - startedAt,
        chars: text.length,
        bytes: bytes.length,
        detail: 'Fish Audio returned an invalid WAV payload',
      })
      return json(502, {
        error: 'Fish Audio returned audio in an unexpected format. No audio was played.',
        code: 'FISH_INVALID_AUDIO_FORMAT',
      })
    }
    const synthesisMs = now() - startedAt
    logTtsTiming({
      stage: 'synthesized',
      ms: synthesisMs,
      chars: text.length,
      bytes: bytes.length,
    })

    return { status: 200, bytes, contentType: 'audio/wav' }
  } catch (error) {
    logTtsTiming({
      stage: 'failed',
      ms: now() - startedAt,
      chars: text.length,
      detail: error instanceof Error ? error.message : 'unknown error',
    })
    return json(502, { error: 'Could not reach Fish Audio. Check your internet connection and try again.', code: 'FISH_NETWORK_ERROR' })
  }
}

const OPEN_METEO_GEOCODING = 'https://geocoding-api.open-meteo.com/v1/search'
const OPEN_METEO_FORECAST = 'https://api.open-meteo.com/v1/forecast'

async function weather({ location, fetchImpl }: { location: string; fetchImpl: typeof fetch }): Promise<LocalReply> {
  const query = location.trim()
  if (query.length < 2 || query.length > 120) return json(400, { error: 'Enter a valid city or place name.' })
  try {
    const geocodeUrl = new URL(OPEN_METEO_GEOCODING)
    geocodeUrl.searchParams.set('name', query)
    geocodeUrl.searchParams.set('count', '1')
    geocodeUrl.searchParams.set('language', 'en')
    geocodeUrl.searchParams.set('format', 'json')
    const geoResponse = await fetchImpl(geocodeUrl.toString(), { signal: AbortSignal.timeout(10000) })
    if (!geoResponse.ok) return json(502, { error: 'Weather location lookup failed.' })
    const geo = await geoResponse.json() as { results?: Array<{ name?: string; admin1?: string; country?: string; latitude?: number; longitude?: number; timezone?: string }> }
    const place = geo.results?.[0]
    if (!place || typeof place.latitude !== 'number' || typeof place.longitude !== 'number') {
      return json(404, { error: 'I could not find that location. Try a nearby city name.' })
    }
    const forecastUrl = new URL(OPEN_METEO_FORECAST)
    forecastUrl.searchParams.set('latitude', String(place.latitude))
    forecastUrl.searchParams.set('longitude', String(place.longitude))
    forecastUrl.searchParams.set('current', 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m')
    forecastUrl.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_probability_max')
    forecastUrl.searchParams.set('forecast_days', '3')
    forecastUrl.searchParams.set('timezone', place.timezone || 'auto')
    const forecastResponse = await fetchImpl(forecastUrl.toString(), { signal: AbortSignal.timeout(10000) })
    if (!forecastResponse.ok) return json(502, { error: 'Weather forecast is temporarily unavailable.' })
    const forecast = await forecastResponse.json()
    return json(200, {
      location: { name: place.name || query, region: place.admin1 || '', country: place.country || '' },
      source: 'Open-Meteo',
      current: (forecast as Record<string, unknown>).current || null,
      daily: (forecast as Record<string, unknown>).daily || null,
      timezone: (forecast as Record<string, unknown>).timezone || place.timezone || 'auto',
    })
  } catch {
    return json(502, { error: 'Could not retrieve the weather. Check your internet connection and try again.' })
  }
}

async function search({
  query,
  key,
  fetchImpl,
}: {
  query: string
  key: string
  fetchImpl: typeof fetch
}): Promise<LocalReply> {
  try {
    const response = await fetchImpl(TAVILY_SEARCH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, max_results: 5, search_depth: 'basic' }),
      signal: AbortSignal.timeout(15000),
    })

    if (!response.ok) {
      return json(response.status === 401 || response.status === 403 ? 503 : 502, {
        error: 'Web search failed',
      })
    }

    const data = (await response.json()) as { results?: unknown }
    const results = Array.isArray(data.results)
      ? data.results
          .filter((item): item is { title: string; url: string; content: string } => {
            const candidate = item as { title?: unknown; url?: unknown; content?: unknown }
            return (
              typeof candidate.title === 'string' &&
              typeof candidate.url === 'string' &&
              typeof candidate.content === 'string'
            )
          })
          .map((item) => ({
            title: item.title.slice(0, 200),
            url: item.url,
            content: item.content.slice(0, 4000),
          }))
      : []

    return json(200, { results })
  } catch {
    return json(502, { error: 'Web search failed' })
  }
}

/** Answers the routes the app can serve on its own. Returns null for the rest. */
export async function localRoute(
  path: string,
  body: Record<string, unknown>,
  deps: LocalDeps,
  method = 'POST'
): Promise<LocalReply | null> {
  const route = path.replace(/^\/+/, '/').split('?')[0]

  if (route === '/api/status') {
    return json(200, { online: true, core: 'in-app' })
  }

  if (route === '/api/tts') {
    const text = typeof body.text === 'string' ? body.text : ''
    if (!text.trim() || text.length > MAX_SPEECH_CHARS) {
      return json(400, { error: 'Invalid speech text' })
    }
    if (!deps.keys.fish) {
      return json(503, { error: 'Fish Audio key not configured' })
    }
    return synthesize({ text, key: deps.keys.fish, voice: deps.keys.voice, fetchImpl: deps.fetchImpl, now: deps.now })
  }

  if (route === '/api/weather') {
    const location = typeof body.location === 'string' ? body.location : ''
    return weather({ location, fetchImpl: deps.fetchImpl })
  }

  if (route === '/api/search') {
    const query = typeof body.query === 'string' ? body.query.trim() : ''
    if (query.length < 3 || query.length > 500) {
      return json(400, { error: 'Invalid search query' })
    }
    if (!deps.keys.tavily) {
      return json(503, { error: 'Search key not configured' })
    }
    return search({ query, key: deps.keys.tavily, fetchImpl: deps.fetchImpl })
  }

  if (route === '/api/agent' && method !== 'GET') {
    const messages = Array.isArray(body.messages) ? body.messages : []
    if (!messages.length) return json(400, { error: 'Invalid messages' })
    if (!deps.keys.groq && !deps.keys.nvidia) return json(503, { error: 'NVIDIA or Groq API key not configured. Add a provider key in NOVA settings.' })

    const memories = Array.isArray(body.memories)
      ? body.memories.filter((memory): memory is string => typeof memory === 'string').slice(0, 20)
      : []

    const raw = body.attachment
    const attachment = raw && typeof raw === 'object'
      ? (() => {
          const value = raw as Record<string, unknown>
          if (typeof value.name !== 'string' || typeof value.mime !== 'string') return undefined
          return {
            name: value.name.slice(0, 200),
            mime: value.mime.slice(0, 120),
            ...(typeof value.size === 'number' ? { size: value.size } : {}),
            ...(typeof value.text === 'string' ? { text: value.text } : {}),
            ...(value.truncated === true ? { truncated: true } : {}),
            ...(typeof value.dataUrl === 'string' ? { dataUrl: value.dataUrl } : {}),
          }
        })()
      : undefined

    const rawList = body.attachments
    const attachments = Array.isArray(rawList)
      ? rawList
          .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
          .map((value) => {
            if (typeof value.name !== 'string' || typeof value.mime !== 'string') return undefined
            return {
              name: value.name.slice(0, 200),
              mime: value.mime.slice(0, 120),
              ...(typeof value.size === 'number' ? { size: value.size } : {}),
              ...(typeof value.text === 'string' ? { text: value.text } : {}),
              ...(value.truncated === true ? { truncated: true } : {}),
              ...(typeof value.dataUrl === 'string' ? { dataUrl: value.dataUrl } : {}),
            }
          })
          .filter((item): item is NonNullable<typeof item> => !!item)
      : undefined

    // Enforce the same 5 MB aggregate attachment budget at the in-app
    // boundary, not only in the file picker (which can be bypassed by callers).
    // Count both API fields if a caller supplies both; never let one bypass the budget.
    const incomingAttachments = [...(attachment ? [attachment] : []), ...(attachments ?? [])]
    const maxAttachmentBytes = 5 * 1024 * 1024
    let attachmentBytes = 0
    for (const item of incomingAttachments) {
      let size = item.size
      // The primary image attachment is supplied as a data URL and historically
      // has no separate size field. Derive its decoded byte count safely.
      if (size === undefined && typeof item.dataUrl === 'string') {
        const match = item.dataUrl.match(/^data:[^;,]+;base64,([a-z0-9+/]*={0,2})$/i)
        if (match) {
          const encoded = match[1]
          size = Math.max(0, Math.floor(encoded.length * 3 / 4) - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0))
        }
      } else if (size === undefined && typeof item.text === 'string') {
        size = new TextEncoder().encode(item.text).byteLength
      }
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > maxAttachmentBytes) {
        return json(400, { error: 'Invalid attachment size. Each file must be 5 MB or smaller.', code: 'INVALID_ATTACHMENT_SIZE' })
      }
      attachmentBytes += size
      if (attachmentBytes > maxAttachmentBytes) {
        return json(413, { error: 'Attachments exceed NOVA\'s 5 MB total limit. Attach fewer or smaller files.', code: 'ATTACHMENT_LIMIT_EXCEEDED' })
      }
      if (typeof item.text === 'string' && item.text.length > 40000) {
        return json(400, { error: 'Attachment text exceeds the 40,000-character processing limit.', code: 'ATTACHMENT_TEXT_TOO_LARGE' })
      }
      if (typeof item.dataUrl === 'string' && item.dataUrl.length > Math.ceil(maxAttachmentBytes * 4 / 3) + 256) {
        return json(413, { error: 'Attachment data exceeds NOVA\'s 5 MB total limit.', code: 'ATTACHMENT_LIMIT_EXCEEDED' })
      }
    }

    const taskId = startChatTask({
      messages,
      memories,
      apiKey: deps.keys.groq,
      nvidiaKey: deps.keys.nvidia,
      tavilyKey: deps.keys.tavily,
      fishKey: deps.keys.fish,
      voice: deps.keys.voice,
      fetchImpl: deps.fetchImpl,
      ...(attachment ? { attachment } : {}),
      ...(attachments && attachments.length ? { attachments } : {}),
    })

    return json(200, { taskId })
  }

  const taskMatch = route.match(/^\/api\/agent\/tasks\/([^/]+)$/)
  if (taskMatch) {
    const task = getChatTask(decodeURIComponent(taskMatch[1]))
    if (!task) return json(404, { error: 'Task not found or expired.' })
    return json(200, chatTaskPayload(task))
  }

  const cancelMatch = route.match(/^\/api\/agent\/tasks\/([^/]+)\/cancel$/)
  if (cancelMatch) {
    const taskId = decodeURIComponent(cancelMatch[1])
    return cancelChatTask(taskId)
      ? json(200, { taskId, status: 'cancelled' })
      : json(404, { error: 'Task not found or expired.' })
  }

  if (/^\/api\/agent\/tasks\/[^/]+\/claims\/\d+\/review$/.test(route)) {
    return json(501, { error: 'Claim review is not available in the phone-only NOVA build yet.', code: 'FEATURE_NOT_AVAILABLE_IN_PHONE_BUILD' })
  }

  if (route === '/api/cancel' && method !== 'GET') {
    return cancelDraft(String(body.id ?? ''))
      ? json(200, { cancelled: true })
      : json(404, { error: 'Draft not found or expired.' })
  }

  // The user tapped Send on a draft: NOVA only fills the message in the phone's own app.
  if (route === '/api/approve' && method !== 'GET') {
    const handoff = draftHandoff(String(body.id ?? ''), String(body.approvalToken ?? ''))
    if (!handoff) return json(404, { error: 'Draft not found or expired.' })
    return json(200, { mode: 'handoff', url: handoff.url, note: handoff.note })
  }

  // Phone actions stay on-device. Authorization is recorded only after the
  // UI's explicit approval and each progress update is tied to a random session.
  if (route === '/api/phone-action/authorize' && method !== 'GET') {
    const result = authorizePhoneAction({
      id: String(body.id ?? ''),
      kind: String(body.kind ?? '') as 'alarm' | 'timer' | 'calendar_event' | 'open_app' | 'call',
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      approvalToken: String(body.approvalToken ?? ''),
      params: body.params && typeof body.params === 'object' && !Array.isArray(body.params) ? body.params as Record<string, unknown> : {},
    })
    return result.authorized ? json(200, result) : json(403, result)
  }

  if (route === '/api/phone-action/progress' && method !== 'GET') {
    const status = String(body.status ?? '')
    if (!['started', 'completed', 'failed', 'handoff_ready'].includes(status)) {
      return json(400, { error: 'Invalid phone-action status.' })
    }
    const result = advancePhoneAction({
      sessionToken: String(body.sessionToken ?? ''),
      status: status as 'started' | 'completed' | 'failed' | 'handoff_ready',
      failureReason: typeof body.failureReason === 'string' ? body.failureReason.slice(0, 300) : undefined,
    })
    return result.ok ? json(200, result) : json(403, result)
  }

  if (route === '/api/phone-actions/history' && method === 'GET') {
    const query = path.includes('?') ? new URLSearchParams(path.slice(path.indexOf('?') + 1)) : new URLSearchParams()
    const rawLimit = query.get('limit')
    const limit = rawLimit === null ? 30 : Number(rawLimit)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return json(400, { error: 'limit must be an integer from 1 to 100.' })
    }
    return json(200, { events: listPhoneActionHistory(limit) })
  }

  if (route === '/api/drafts/history' && method === 'GET') {
    const query = path.includes('?') ? new URLSearchParams(path.slice(path.indexOf('?') + 1)) : new URLSearchParams()
    const rawLimit = query.get('limit')
    const limit = rawLimit === null ? 100 : Number(rawLimit)
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return json(400, { error: 'limit must be an integer from 1 to 200.' })
    }
    try {
      return json(200, { events: listLocalDraftHistory({ limit }) })
    } catch {
      return json(503, { error: 'Outbound action history is temporarily unavailable.' })
    }
  }

  return null
}

function toResponse(reply: LocalReply): Response {
  if (reply.bytes) {
    return new Response(reply.bytes, {
      status: reply.status,
      headers: { 'Content-Type': reply.contentType || 'application/octet-stream' },
    })
  }

  return new Response(JSON.stringify(reply.json ?? {}), {
    status: reply.status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Entry point used by apiFetch(): a Response when this device can answer, else null. */
export async function handleLocalRequest(
  path: string,
  options: RequestInit
): Promise<Response | null> {
  const method = (options.method || 'GET').toUpperCase()

  let body: Record<string, unknown> = {}
  if (typeof options.body === 'string') {
    try {
      const parsed: unknown = JSON.parse(options.body)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Response(JSON.stringify({ error: 'Request body must be a JSON object.', code: 'INVALID_REQUEST_BODY' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      body = parsed as Record<string, unknown>
    } catch {
      return new Response(JSON.stringify({ error: 'Request body contains invalid JSON.', code: 'INVALID_REQUEST_BODY' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
    }
  }

  let keys: { fish: string; tavily: string; voice: string; groq: string; nvidia?: string }
  try {
    keys = await getDeviceKeys()
  } catch {
    return new Response(JSON.stringify({ error: 'NOVA secure storage is unavailable. Provider credentials were not loaded.', code: 'SECURE_STORAGE_UNAVAILABLE' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
  }

  const reply = await localRoute(
    path,
    body,
    {
      fetchImpl: (...args) => fetch(...args),
      keys,
      now: () => Date.now(),
    },
    method
  )

  if (reply) return toResponse(reply)
  return new Response(JSON.stringify({ error: 'This feature is not available in the phone-only NOVA build yet.', code: 'FEATURE_NOT_AVAILABLE_IN_PHONE_BUILD', path }), { status: 501, headers: { 'Content-Type': 'application/json' } })
}
