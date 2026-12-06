import assert from 'node:assert/strict'
import { localRoute } from '../src/core/localApi.ts'
import { getChatTask } from '../src/core/inAppAgent.ts'

function sseResponse(chunks) {
  const encoder = new TextEncoder()
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

function event(text, model = 'openai/gpt-oss-120b') {
  return `data: ${JSON.stringify({ model, choices: [{ delta: { content: text } }] })}\n\n`
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(taskId, wanted, tries = 100) {
  for (let i = 0; i < tries; i += 1) {
    const task = getChatTask(taskId)
    if (task && task.status === wanted) return task
    await sleep(10)
  }
  throw new Error(`task never reached ${wanted}: ${JSON.stringify(getChatTask(taskId))}`)
}

let lastRequest = null

function deps(reply) {
  return {
    fetchImpl: async (url, init) => {
      lastRequest = { url, init }
      return reply(url, init)
    },
    keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
    now: () => 1000,
  }
}

// The client's start call returns a task id immediately, like the server did.
{
  lastRequest = null
  const started = await localRoute(
    '/api/agent',
    {
      messages: [
        { role: 'user', content: 'ഹായ്' },
        { role: 'assistant', content: 'ഹലോ' },
        { role: 'user', content: 'ഒരു വാക്യത്തിൽ പറയൂ' },
      ],
      memories: ['ഉപയോക്താവ് മലയാളം സംസാരിക്കുന്നു'],
    },
    deps(async () => sseResponse([event('ഹലോ'), event(' നോവ'), 'data: [DONE]\n\n']))
  )

  assert.equal(started.status, 200)
  assert.match(started.json.taskId, /^app-/, 'the phone issues its own task id')

  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ഹലോ നോവ')
  assert.equal(task.result.model, 'openai/gpt-oss-120b')

  assert.equal(lastRequest.url, 'https://api.groq.com/openai/v1/chat/completions')
  assert.equal(lastRequest.init.headers.Authorization, 'Bearer gsk-test')
  const sent = JSON.parse(lastRequest.init.body)
  assert.equal(sent.stream, true)
  assert.equal(sent.model, 'openai/gpt-oss-120b')
  assert.match(sent.messages[0].content, /You are NOVA/)
  assert.match(sent.messages[0].content, /മലയാളം/, 'memories are given to the model')
  assert.equal(sent.messages.at(-1).content, 'ഒരു വാക്യത്തിൽ പറയൂ')
}

// The poll route returns the running partial text so speech can start early.
{
  let release
  const gate = new Promise((resolve) => { release = resolve })

  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'long answer' }] },
    deps(async () => {
      await gate
      return sseResponse([event('ഒന്ന് '), event('രണ്ട്'), 'data: [DONE]\n\n'])
    })
  )

  await sleep(20)

  const polled = await localRoute(`/api/agent/tasks/${started.json.taskId}`, {}, deps(async () => sseResponse([])), 'GET')
  assert.equal(polled.status, 200)
  assert.equal(polled.json.status, 'running')

  release()
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ഒന്ന് രണ്ട്')
}

// A cancel stops the task without an error for the UI.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'stop me' }] },
    deps(async (_url, init) => {
      await new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
      })
      throw new Error('unreachable')
    })
  )

  await sleep(20)
  const cancelled = await localRoute(`/api/agent/tasks/${started.json.taskId}/cancel`, {}, deps(async () => sseResponse([])))
  assert.equal(cancelled.status, 200)

  const task = getChatTask(started.json.taskId)
  assert.equal(task.status, 'cancelled')
}

// A provider failure becomes a failed task with a readable error.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'hello' }] },
    deps(async () => new Response('nope', { status: 500 }))
  )

  const task = await waitFor(started.json.taskId, 'failed')
  assert.match(task.error, /Groq HTTP 500/)
}

// No Groq key means the app says how to fix it instead of calling out.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'hello' }] },
    { ...deps(async () => sseResponse([])), keys: { groq: '', fish: '', tavily: '', voice: '' } }
  )
  assert.equal(started.status, 503)
}

// An unknown task id is a 404, like the server.
{
  const missing = await localRoute('/api/agent/tasks/nope', {}, deps(async () => sseResponse([])), 'GET')
  assert.equal(missing.status, 404)
}

// A tool round: search, cards and a phone action, then the spoken answer.
{
  const seen = []
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'ഇന്നത്തെ വാർത്ത ഏത്? ഒരു അലാറം 7 മണിക്ക് വയ്ക്കൂ' }] },
    {
      fetchImpl: async (url, init) => {
        seen.push(String(url))
        if (String(url).includes('tavily.com/search')) {
          return new Response(
            JSON.stringify({
              answer: 'Today headline',
              results: [{ title: 'News', url: 'https://example.com/news', content: 'Something happened' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (String(url).includes('tavily.com/extract')) {
          return new Response(JSON.stringify({ results: [{ url: 'https://example.com/news', raw_content: 'Full page text' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }

        const body = JSON.parse(init.body)
        const isFirst = !body.messages.some((m) => m.role === 'tool')

        if (isFirst) {
          const call = (id, name, args) => ({
            id,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          })
          return sseResponse([
            `data: ${JSON.stringify({
              choices: [{ delta: { tool_calls: [{ index: 0, ...call('c1', 'web_search', { query: 'news' }) }] } }],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [{ delta: { tool_calls: [{ index: 1, ...call('c2', 'propose_phone_action', { kind: 'alarm', hour: 7, minute: 0 }) }] } }],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [{ delta: { tool_calls: [{ index: 2, ...call('c3', 'show_cards', { cards: [{ type: 'list', title: 'News', body: 'Today', items: ['One', 'Two'] }] }) }] } }],
            })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }

        // Every tool result must be handed back before the final answer.
        const toolMessages = body.messages.filter((m) => m.role === 'tool')
        const outputs = toolMessages.map((m) => m.content).join('\n')
        return sseResponse([
          event(outputs.includes('Something happened') ? 'ഇന്നത്തെ വാർത്ത കിട്ടി. ' : 'MISSING '),
          event('അലാറം തയ്യാറാക്കി.'),
          'data: [DONE]\n\n',
        ])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: 'tvly-test', voice: '' },
      now: () => 1000,
    }
  )

  const task = await waitFor(started.json.taskId, 'completed')

  assert.equal(seen.filter((u) => u.includes('groq')).length, 2, 'tool round, then the answer')
  assert.equal(seen.filter((u) => u.includes('tavily.com/search')).length, 1)
  assert.equal(task.result.reply, 'ഇന്നത്തെ വാർത്ത കിട്ടി. അലാറം തയ്യാറാക്കി.')
  assert.equal(task.result.cards.length, 1)
  assert.equal(task.result.cards[0].items.length, 2)
  assert.equal(task.result.actions.length, 1)
  assert.equal(task.result.actions[0].kind, 'alarm')
  assert.equal(task.result.actions[0].params.hour, 7)
  assert.match(task.result.actions[0].summary, /07:00/)
  assert.deepEqual(task.result.sources, [{ title: 'News', url: 'https://example.com/news' }])
  assert.ok(task.progress.some((p) => /Searching the web/.test(p.message)))
}

// Search without a Tavily key says so instead of failing the whole answer.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'latest news' }] },
    {
      fetchImpl: async (url, init) => {
        if (String(url).includes('tavily')) return new Response('{}', { status: 200 })
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          return sseResponse([
            `data: ${JSON.stringify({
              choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'web_search', arguments: '{"query":"news"}' } }] } }],
            })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const tool = body.messages.find((m) => m.role === 'tool')
        return sseResponse([event(/Tavily key/.test(tool.content) ? 'Search needs a key.' : 'WRONG'), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )

  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'Search needs a key.')
}

console.log('NOVA in-app agent tests passed.')
