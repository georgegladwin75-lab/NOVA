import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { localRoute } from '../src/core/localApi.ts'
import { issueLocalPhoneActionApproval } from '../src/core/localPhoneActionApproval.ts'

const calls = []

function makeDeps({ fish = '', tavily = '', voice = '', reply } = {}) {
  return {
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return reply(url, init)
    },
    keys: { fish, tavily, voice, groq: '' },
    now: () => 1000,
  }
}

const audioReply = async () => {
  const wav = new Uint8Array(44)
  wav.set([0x52,0x49,0x46,0x46], 0) // RIFF
  wav.set([0x57,0x41,0x56,0x45], 8) // WAVE
  wav.set([0x66,0x6d,0x74,0x20], 12) // fmt
  wav.set([0x64,0x61,0x74,0x61], 36) // data
  return new Response(wav, {
    status: 200,
    headers: { 'Content-Type': 'audio/wav' },
  })
}

// TTS runs on the phone with the device key.
{
  calls.length = 0
  const reply = await localRoute(
    '/api/tts',
    { text: ' ഹലോ, ഇത് ഒരു പരീക്ഷണം. ' },
    makeDeps({ fish: 'fish-key', voice: 'voice-1', reply: audioReply })
  )

  assert.equal(reply.status, 200)
  assert.equal(reply.contentType, 'audio/wav')
  assert.equal(reply.bytes.length, 6, 'the audio bytes are handed back to the player')
  assert.equal(calls[0].url, 'https://api.fish.audio/v1/tts')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer fish-key')
  assert.equal(calls[0].init.headers.model, 's2.1-pro-free')
  const body = JSON.parse(calls[0].init.body)
  assert.equal(body.text, 'ഹലോ, ഇത് ഒരു പരീക്ഷണം.')
  assert.equal(body.format, 'wav')
  assert.equal(body.reference_id, 'voice-1')
  assert.ok(Array.isArray(body.pronunciation_dictionary), 'the pronunciation fixes stay')
}

// A successful HTTP response is not enough: reject non-WAV payloads before playback.
{
  const reply = await localRoute('/api/tts', { text: 'hello' }, makeDeps({
    fish: 'fish-key',
    reply: async () => new Response(JSON.stringify({ error: 'not audio' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  }))
  assert.equal(reply.status, 502)
  assert.equal(reply.json.code, 'FISH_INVALID_AUDIO_FORMAT')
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

// Fish Audio failures remain actionable without exposing credentials.
{
  const reply = await localRoute(
    '/api/tts',
    { text: 'hi' },
    makeDeps({ fish: 'k', reply: async () => new Response('nope', { status: 401 }) })
  )
  assert.equal(reply.status, 401)
  assert.equal(reply.json.code, 'FISH_AUTH_FAILED')
  assert.match(reply.json.error, /API key/)
}
{
  const reply = await localRoute(
    '/api/tts',
    { text: 'hi' },
    makeDeps({ fish: 'k', reply: async () => new Response('slow down', { status: 429 }) })
  )
  assert.equal(reply.status, 429)
  assert.equal(reply.json.code, 'FISH_RATE_LIMITED')
}
{
  const reply = await localRoute(
    '/api/tts',
    { text: 'hi' },
    makeDeps({ fish: 'k', reply: async () => new Response('unavailable', { status: 503 }) })
  )
  assert.equal(reply.status, 502)
  assert.equal(reply.json.code, 'FISH_PROVIDER_UNAVAILABLE')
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

// The in-app API independently enforces the aggregate attachment budget.
{
  const reply = await localRoute(
    '/api/agent',
    {
      messages: [{ role: 'user', content: 'inspect these files' }],
      attachments: [
        { name: 'one.txt', mime: 'text/plain', size: 3 * 1024 * 1024, text: 'one' },
        { name: 'two.txt', mime: 'text/plain', size: 3 * 1024 * 1024, text: 'two' },
      ],
    },
    {
      fetchImpl: async () => { throw new Error('provider must not be called') },
      keys: { fish: '', tavily: '', voice: '', groq: 'gsk-test' },
      now: () => 1000,
    }
  )
  assert.equal(reply.status, 413)
  assert.equal(reply.json.code, 'ATTACHMENT_LIMIT_EXCEEDED')
}

// A single attachment cannot bypass the aggregate budget when an attachment list is also supplied.
{
  const reply = await localRoute(
    '/api/agent',
    {
      messages: [{ role: 'user', content: 'inspect both attachments' }],
      attachment: { name: 'primary.bin', mime: 'application/octet-stream', size: 3 * 1024 * 1024 },
      attachments: [
        { name: 'extra.bin', mime: 'application/octet-stream', size: 3 * 1024 * 1024 },
      ],
    },
    {
      fetchImpl: async () => { throw new Error('provider must not be called') },
      keys: { fish: '', tavily: '', voice: '', groq: 'gsk-test' },
      now: () => 1000,
    }
  )
  assert.equal(reply.status, 413)
  assert.equal(reply.json.code, 'ATTACHMENT_LIMIT_EXCEEDED')
}

// Oversized extracted text is rejected, not silently truncated before validation.
{
  const reply = await localRoute(
    '/api/agent',
    {
      messages: [{ role: 'user', content: 'inspect this text file' }],
      attachment: { name: 'large.txt', mime: 'text/plain', text: 'x'.repeat(40001) },
    },
    {
      fetchImpl: async () => { throw new Error('provider must not be called') },
      keys: { fish: '', tavily: '', voice: '', groq: 'gsk-test' },
      now: () => 1000,
    }
  )
  assert.equal(reply.status, 400)
  assert.equal(reply.json.code, 'ATTACHMENT_TEXT_TOO_LARGE')
}

// A primary image may omit size because its decoded length is derived from its data URL.
{
  const reply = await localRoute(
    '/api/agent',
    {
      messages: [{ role: 'user', content: 'describe this image' }],
      attachment: { name: 'image.png', mime: 'image/png', dataUrl: 'data:image/png;base64,AA==' },
    },
    {
      fetchImpl: async () => new Response('unavailable', { status: 500 }),
      keys: { fish: '', tavily: '', voice: '', groq: 'gsk-test' },
      now: () => 1000,
    }
  )
  assert.equal(reply.status, 200, 'a valid data URL without a size field is accepted')
  await localRoute(`/api/agent/tasks/${reply.json.taskId}/cancel`, {}, {
    fetchImpl: async () => new Response('', { status: 200 }),
    keys: { fish: '', tavily: '', voice: '', groq: 'gsk-test' },
    now: () => 1000,
  })
}

// Negative, fractional, and missing attachment sizes are rejected before a task starts.
{
  for (const size of [-1, 1.5, undefined]) {
    const reply = await localRoute(
      '/api/agent',
      {
        messages: [{ role: 'user', content: 'inspect this file' }],
        attachment: { name: 'bad.bin', mime: 'application/octet-stream', ...(size === undefined ? {} : { size }) },
      },
      {
        fetchImpl: async () => { throw new Error('provider must not be called') },
        keys: { fish: '', tavily: '', voice: '', groq: 'gsk-test' },
        now: () => 1000,
      }
    )
    assert.equal(reply.status, 400)
    assert.equal(reply.json.code, 'INVALID_ATTACHMENT_SIZE')
  }
}

// Without a search key the caller gets 503, like the server did.
{
  const reply = await localRoute('/api/search', { query: 'nova ai' }, makeDeps({}))
  assert.equal(reply.status, 503)
}

// Weather is handled locally and validates its required location.
{
  const weather = await localRoute('/api/weather', {}, makeDeps({}))
  assert.equal(weather.status, 400)
  assert.equal(await localRoute('/api/google/status', {}, makeDeps({})), null)
}

// Status answers locally so the app can tell it is running on its own.
{
  const reply = await localRoute('/api/status', {}, makeDeps({}))
  assert.equal(reply.status, 200)
  assert.equal(reply.json.core, 'in-app')
}


// Local phone-action history requires an exact, one-time approval capability.
{
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  const deps = makeDeps({});
  const params = { seconds: 90, message: 'Tea' };
  const denied = await localRoute('/api/phone-action/authorize', {
    id: 'missing-approval', kind: 'alarm', params, approvalToken: 'arbitrary-string'
  }, deps);
  assert.equal(denied.status, 403, 'an arbitrary non-empty string is not an approval');

  const wrongParamsToken = issueLocalPhoneActionApproval({ id: 'test-action-1', kind: 'timer', params });
  const wrongParams = await localRoute('/api/phone-action/authorize', {
    id: 'test-action-1', kind: 'timer', summary: 'Tea timer',
    params: { seconds: 999, message: 'Tea' }, approvalToken: wrongParamsToken
  }, deps);
  assert.equal(wrongParams.status, 403, 'approval is bound to exact action parameters');

  const approvalToken = issueLocalPhoneActionApproval({ id: 'test-action-1', kind: 'timer', params });
  const authorized = await localRoute('/api/phone-action/authorize', {
    id: 'test-action-1', kind: 'timer', summary: 'Tea timer', params, approvalToken
  }, deps);
  assert.equal(authorized.status, 200);
  const sessionToken = authorized.json.sessionToken;
  assert.equal(typeof sessionToken, 'string');
  assert.ok(sessionToken.length >= 32);

  const historyBefore = await localRoute('/api/phone-actions/history', {}, deps, 'GET');
  assert.equal(historyBefore.json.events[0].status, 'approved');
  assert.equal(historyBefore.json.events[0].summary, 'Tea timer');
  assert.ok(!JSON.stringify(historyBefore.json).includes(sessionToken), 'session tokens never appear in history');

  const invalidSession = await localRoute('/api/phone-action/progress', {
    sessionToken: 'not-a-real-session', status: 'started'
  }, deps);
  assert.equal(invalidSession.status, 403);
  const started = await localRoute('/api/phone-action/progress', { sessionToken, status: 'started' }, deps);
  assert.equal(started.status, 200);
  const completed = await localRoute('/api/phone-action/progress', { sessionToken, status: 'completed' }, deps);
  assert.equal(completed.status, 200);
  const replay = await localRoute('/api/phone-action/progress', { sessionToken, status: 'failed' }, deps);
  assert.equal(replay.status, 403, 'terminal actions cannot be replayed or rewritten');

  const historyAfter = await localRoute('/api/phone-actions/history', {}, deps, 'GET');
  assert.equal(historyAfter.json.events[0].status, 'completed');
  const boundedHistory = await localRoute('/api/phone-actions/history?limit=1', {}, deps, 'GET');
  assert.equal(boundedHistory.status, 200);
  assert.equal(boundedHistory.json.events.length, 1, 'phone-action history honours its bounded page size');
  const invalidHistoryLimit = await localRoute('/api/phone-actions/history?limit=101', {}, deps, 'GET');
  assert.equal(invalidHistoryLimit.status, 400, 'phone-action history rejects oversized pages');
  const replayApproval = await localRoute('/api/phone-action/authorize', {
    id: 'test-action-1', kind: 'timer', params, approvalToken
  }, deps);
  assert.equal(replayApproval.status, 403, 'approval capabilities are one-time');
  globalThis.localStorage = undefined;
}

// Failed actions retain a short, privacy-filtered reason so the user can diagnose failures.
{
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
  const deps = makeDeps({});
  const params = { app: 'files' };
  const approvalToken = issueLocalPhoneActionApproval({ id: 'failed-open-files', kind: 'open_app', params });
  const auth = await localRoute('/api/phone-action/authorize', { id: 'failed-open-files', kind: 'open_app', summary: 'Open files', params, approvalToken }, deps);
  assert.equal(auth.status, 200);
  await localRoute('/api/phone-action/progress', { sessionToken: auth.json.sessionToken, status: 'started' }, deps);
  await localRoute('/api/phone-action/progress', { sessionToken: auth.json.sessionToken, status: 'failed', failureReason: 'No app on this phone can do that. user@example.com +919876543210 https://example.com/private' }, deps);
  const history = await localRoute('/api/phone-actions/history', {}, deps, 'GET');
  assert.equal(history.json.events[0].status, 'failed');
  assert.match(history.json.events[0].failureReason, /No app on this phone/);
  assert.equal(JSON.stringify(history.json).includes('user@example.com'), false);
  assert.equal(JSON.stringify(history.json).includes('+919876543210'), false);
  assert.equal(JSON.stringify(history.json).includes('https://example.com/private'), false);
  globalThis.localStorage = undefined;
}

// Weather lookup is available locally without a separate NOVA server or paid API key.
{
  const urls = [];
  const reply = await localRoute('/api/weather', { location: 'Kozhikode' }, makeDeps({
    reply: async url => {
      urls.push(String(url));
      if (String(url).includes('geocoding-api')) return new Response(JSON.stringify({
        results: [{ name: 'Kozhikode', admin1: 'Kerala', country: 'India', latitude: 11.25, longitude: 75.78, timezone: 'Asia/Kolkata' }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({
        timezone: 'Asia/Kolkata',
        current: { temperature_2m: 29, weather_code: 2 },
        daily: { time: ['2026-12-16'], temperature_2m_max: [30], temperature_2m_min: [24] }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  }));
  assert.equal(reply.status, 200);
  assert.equal(reply.json.location.name, 'Kozhikode');
  assert.equal(reply.json.location.country, 'India');
  assert.equal(reply.json.current.temperature_2m, 29);
  assert.equal(urls.length, 2);
  const missing = await localRoute('/api/weather', { location: 'x' }, makeDeps({ reply: async () => { throw new Error('must not fetch') } }));
  assert.equal(missing.status, 400);
  const notFound = await localRoute('/api/weather', { location: 'Nowhere' }, makeDeps({
    reply: async () => new Response(JSON.stringify({ results: [] }), { status: 200 })
  }));
  assert.equal(notFound.status, 404);
}

// Source-level contracts for the model-to-Android phone-action bridge.
{
  const deviceActions = await readFile(new URL('../src/services/deviceActions.ts', import.meta.url), 'utf8');
  const nativeDevice = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaDevicePlugin.java', import.meta.url), 'utf8');
  const agent = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8');
  assert.match(deviceActions, /minutes:\s*num\(p\.minute \?\? p\.minutes\)/);
  assert.match(nativeDevice, /Intent\.ACTION_OPEN_DOCUMENT/);
  assert.match(agent, /open_app needs app .*files/);
}

console.log('NOVA in-app core tests passed.')


// Unsupported endpoints never fall back to a separate server; malformed bodies fail clearly.
{
  const oldFetch = globalThis.fetch, oldStorage = globalThis.localStorage;
  const values = new Map();
  globalThis.localStorage = { getItem:k=>values.get(k)??null, setItem:(k,v)=>values.set(k,String(v)), removeItem:k=>values.delete(k) };
  let networkCalls = 0;
  globalThis.fetch = async () => { networkCalls++; throw new Error('unexpected network fallback'); };
  const { handleLocalRequest } = await import('../src/core/localApi.ts');
  const unsupported = await handleLocalRequest('/api/google/status', { method: 'GET' });
  assert.equal(unsupported.status, 501);
  assert.equal((await unsupported.json()).code, 'FEATURE_NOT_AVAILABLE_IN_PHONE_BUILD');
  assert.equal((await handleLocalRequest('/api/agent', { method: 'POST', body: '{bad' })).status, 400);
  assert.equal((await handleLocalRequest('/api/agent', { method: 'POST', body: '[]' })).status, 400);
  assert.equal(networkCalls, 0);
  globalThis.fetch = oldFetch; globalThis.localStorage = oldStorage;
}


// Draft cancellation is handled locally and cannot fall through to a server.
{
  const { cancelDraft, draftHandoff } = await import('../src/core/inAppAgent.ts');
  assert.equal(typeof cancelDraft, 'function');
  assert.equal(typeof draftHandoff, 'function');
}


// Draft cancellation is a local operation with a clear not-found result.
{
  const { cancelDraft } = await import('../src/core/inAppAgent.ts');
  assert.equal(cancelDraft('unknown-draft-id'), false);
  const reply = await localRoute('/api/cancel', { id: 'unknown-draft-id' }, makeDeps({}));
  assert.equal(reply.status, 404);
}


// Draft history stays on-device and contains outcome metadata only.
{
  const oldStorage = globalThis.localStorage;
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  const { recordLocalDraftHistory } = await import('../src/core/localDraftHistory.ts');
  recordLocalDraftHistory({ id: 'draft-history-test', kind: 'email', status: 'started', at: 1000, attachmentCount: 2 });
  recordLocalDraftHistory({ id: 'draft-history-test', kind: 'email', status: 'handoff_ready', at: 2000, attachmentCount: 2 });
  const history = await localRoute('/api/drafts/history?limit=1', {}, makeDeps({}), 'GET');
  assert.equal(history.status, 200);
  assert.equal(history.json.events.length, 1);
  assert.equal(history.json.events[0].status, 'handoff_ready');
  assert.equal(history.json.events[0].attachmentCount, 2);
  assert.equal(JSON.stringify(history.json).includes('recipient'), false);
  assert.equal(JSON.stringify(history.json).includes('subject'), false);
  assert.equal(JSON.stringify(history.json).includes('body'), false);
  const invalidLimit = await localRoute('/api/drafts/history?limit=201', {}, makeDeps({}), 'GET');
  assert.equal(invalidLimit.status, 400);
  globalThis.localStorage = oldStorage;
}


// Phone-only UI contract: panels must not expose controls for APIs that return 501.
{
  const securityPanel = await readFile(new URL('../src/components/SecurityPanel.tsx', import.meta.url), 'utf8');
  const sentinelPanel = await readFile(new URL('../src/components/SentinelPanel.tsx', import.meta.url), 'utf8');
  const claimPanel = await readFile(new URL('../src/components/ClaimReviewPanel.tsx', import.meta.url), 'utf8');
  const messageExtras = await readFile(new URL('../src/components/MessageExtras.tsx', import.meta.url), 'utf8');

  assert.doesNotMatch(securityPanel, /apiFetch|\/api\/security\//,
    'phone-only security UI must not call remote identity or audit endpoints');
  assert.doesNotMatch(sentinelPanel, /apiFetch|\/api\/sentinel\//,
    'phone-only Sentinel UI must not offer server-only repository repair controls');
  assert.doesNotMatch(claimPanel, /apiFetch|\/api\/knowledge\/reviews|\/api\/agent\/tasks\//,
    'phone-only evidence UI must not claim persistent review-journal actions');
  assert.doesNotMatch(messageExtras, /\/api\/file-link/,
    'local generated files must not request legacy server file links');
  assert.match(messageExtras, /isLocalFileUrl/,
    'generated phone files must use the local file-opening path');
}



// SMS handoff must not claim delivery when Android only opens the system composer.
{
  const agentActions = await readFile(new URL('../src/services/agentActions.ts', import.meta.url), 'utf8')
  const agent = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
  assert.match(agentActions, /SMS composer opened\. The message has not been sent; tap Send to finish\./)
  assert.doesNotMatch(agentActions, /spoken: 'Sent the message\.', text: 'Sent\.'/)
  assert.match(agent, /Never claim a message was delivered unless the sending provider confirms it\./)
  assert.doesNotMatch(agent, /queued to send the \\?\$\{kind\}/)
}
