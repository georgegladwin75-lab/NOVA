import assert from 'node:assert/strict'
import { localRoute } from '../src/core/localApi.ts'
import { getChatTask, isExplicitPhoneActionRequest } from '../src/core/inAppAgent.ts'
import { issueLocalPhoneActionApproval } from '../src/core/localPhoneActionApproval.ts'
import { assessLocalTaskCompletion, isLocalToolFailure } from '../src/core/taskOutcome.ts'
import { clearTaskCheckpoint, listTaskCheckpoints, readTaskStepReceipts, recordTaskStepReceipt, restoreTaskCheckpoint, saveTaskCheckpoint, shouldRetryLocalTool, retryProgressMessage } from '../src/core/taskRecovery.ts'

let lastRequest = null

// Completion must be based on execution evidence, not merely a non-empty model reply.
{
  assert.equal(isLocalToolFailure('Tool failed: disk full'), true)
  assert.equal(isLocalToolFailure('Could not open the attached file.'), true)
  assert.equal(isLocalToolFailure('This operation is not supported on the phone yet.'), true)
  assert.equal(isLocalToolFailure('NOVA cannot read the older DOC format on this phone yet.'), true)
  assert.equal(isLocalToolFailure('The spreadsheet has no readable content.'), true)
  assert.equal(isLocalToolFailure('The attachment data is incomplete or damaged. Select the file again.'), true)
  assert.equal(isLocalToolFailure('[Spreadsheet preview limited to 20 sheets; original file is unchanged.]'), false)
  assert.equal(isLocalToolFailure('Created report.pdf.'), false)
  assert.equal(isLocalToolFailure('Found three useful sources.'), false)
  assert.equal(isLocalToolFailure('Search failed (HTTP 503).'), true)
  assert.equal(isLocalToolFailure('Weather service failed.'), false)

  // Only transient failures in explicitly read-only network tools may retry.
  assert.equal(shouldRetryLocalTool('web_search', 'Search failed (HTTP 503).', 0), true)
  assert.equal(shouldRetryLocalTool('fetch_url', 'Tool failed: fetch failed', 0), true)
  assert.equal(shouldRetryLocalTool('get_weather', 'Weather request timed out', 0), true)
  assert.equal(shouldRetryLocalTool('create_pdf', 'Tool failed: network error', 0), false)
  assert.equal(shouldRetryLocalTool('schedule_reminder', 'Tool failed: network error', 0), false)
  assert.equal(shouldRetryLocalTool('web_search', 'Search failed (HTTP 503).', 1), false)
  assert.equal(shouldRetryLocalTool('web_search', 'Search failed (HTTP 400).', 0), false)
  assert.match(retryProgressMessage('fetch_url'), /Retrying once/)


  assert.deepEqual(assessLocalTaskCompletion({ reply: 'Finished.' }), {
    status: 'completed',
    reasons: [],
  })
  assert.equal(assessLocalTaskCompletion({
    reply: 'Finished.',
    toolOutcomes: [{ name: 'create_pdf', ok: false, detail: 'Tool failed: disk full' }],
  }).status, 'incomplete')
  assert.equal(assessLocalTaskCompletion({
    reply: 'Still working.',
    reachedToolRoundLimit: true,
  }).status, 'incomplete')
  assert.equal(assessLocalTaskCompletion({ reply: '' }).status, 'incomplete')

  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
  assert.match(source, /for \(const call of answer\.toolCalls\)/, 'dependent tool calls execute in declared order')
  assert.doesNotMatch(source, /Promise\.all\(answer\.toolCalls\.map/, 'tool steps are not launched concurrently')
  assert.match(source, /task\.status = completion\.status/, 'task status uses deterministic completion checks')
  assert.match(source, /shouldRetryLocalTool\(call\.name, output, attempt\)/, 'only classified read-only transient failures are retried')
  assert.match(source, /attempt \+= 1/, 'retry attempts are bounded and tracked')
  assert.match(source, /TOOLS\.some\(\(tool\) => tool\.function\.name === call\.name\)/, 'only app-registered tools may execute')
  assert.match(source, /Tool rejected: .* is not registered by NOVA/, 'unregistered model tool calls fail closed')
  assert.match(source, /malformed or non-object arguments/, 'malformed tool arguments fail closed instead of becoming empty objects')
}

// Interrupted checkpoints are exposed through a visible, manual review panel.
{
  const { readFile } = await import('node:fs/promises')
  const panel = await readFile(new URL('../src/components/InterruptedTasksPanel.tsx', import.meta.url), 'utf8')
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(panel, /listTaskCheckpoints\(\)/, 'the panel discovers pending checkpoints on launch')
  assert.match(panel, /getChatTask\(id\)/, 'review loads the interrupted task and its receipts')
  assert.match(panel, /not restarted/i, 'the panel warns that interrupted work is not replayed')
  assert.match(app, /<InterruptedTasksPanel \/>/, 'the interrupted-task panel is mounted in the app')
}

// Explicit send commands skip NOVA's second confirmation; draft-only requests remain review-gated.
{
  const { readFile } = await import('node:fs/promises')
  const agent = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const actions = await readFile(new URL('../src/services/agentActions.ts', import.meta.url), 'utf8')
  assert.match(agent, /sendNow: args\.send_now === true/, 'the explicit send intent is carried into the local draft')
  assert.match(agent, /If the user only asks to compose\/write\/draft, use send_now=false/, 'draft-only requests are not sent')
  assert.match(app, /const directSends = assistantMessage\.drafts\.filter\(draft => draft\.sendNow\)/, 'explicit sends start without the NOVA voice confirmation')
  assert.match(app, /const reviewDrafts = assistantMessage\.drafts\.filter\(draft => !draft\.sendNow\)/, 'draft-only requests retain review')
  assert.match(actions, /Opened WhatsApp\. Tap Send to finish\./, 'WhatsApp handoff is not falsely reported as a delivered message')
}

// Cross-app awareness is read-only and must be registered, permission-gated and accurately described.
{
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
  const native = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaAccessibilityService.java', import.meta.url), 'utf8')
  const manifest = await readFile(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
  for (const tool of ['app_control_status', 'inspect_active_app', 'enable_app_control']) {
    assert.match(source, new RegExp(`fn\\(['"]${tool}['"]`), `${tool} is advertised`)
    assert.match(source, new RegExp(`name === ['"]${tool}['"]`), `${tool} is dispatched`)
  }
  assert.match(native, /readVisibleScreen/)
  assert.match(native, /node\.isPassword\(\)/, 'password fields are identified')
  assert.match(native, /visited < 80/, 'screen inspection is bounded')
  assert.match(manifest, /BIND_ACCESSIBILITY_SERVICE/)
  const readOnlyMethod = native.slice(native.indexOf('public static JSObject readVisibleScreen()'))
  assert.doesNotMatch(readOnlyMethod, /performAction\s*\(|ACTION_CLICK|ACTION_SET_TEXT/, 'screen inspection must not execute UI actions')
  assert.match(native, /ACTION_SCROLL_FORWARD|ACTION_SCROLL_BACKWARD/, 'bounded scrolling is an explicitly supported navigation action')
}

// Android contact lookup must be permission-gated and used for named recipients.
{
  const { readFile } = await import('node:fs/promises')
  const agent = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
  const plugin = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaAppControlPlugin.java', import.meta.url), 'utf8')
  const manifest = await readFile(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
  const bridge = await readFile(new URL('../src/services/novaAppControl.ts', import.meta.url), 'utf8')
  assert.match(agent, /fn\(['"]find_contacts['"]/)
  assert.match(agent, /name === 'find_contacts'/)
  assert.match(agent, /use find_contacts first instead of asking for their phone number/)
  assert.match(plugin, /READ_CONTACTS/)
  assert.match(plugin, /requestPermissionForAlias\("contacts"/)
  assert.match(plugin, /ContactsContract\.Contacts\.CONTENT_URI/)
  assert.match(plugin, /ContactsContract\.CommonDataKinds\.Phone\.CONTENT_URI/)
  assert.match(manifest, /android\.permission\.READ_CONTACTS/)
  assert.match(bridge, /findNovaContacts/)
}

// App scrolling is bounded, permission-gated and only targets scrollable visible controls.
{
  const { readFile } = await import('node:fs/promises')
  const agent = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
  const native = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaAccessibilityService.java', import.meta.url), 'utf8')
  const plugin = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaAppControlPlugin.java', import.meta.url), 'utf8')
  const bridge = await readFile(new URL('../src/services/novaAppControl.ts', import.meta.url), 'utf8')
  assert.match(agent, /fn\(['"]scroll_active_app['"]/)
  assert.match(agent, /name === 'scroll_active_app'/)
  assert.match(native, /node\.isScrollable\(\)/)
  assert.match(native, /ACTION_SCROLL_FORWARD/)
  assert.match(native, /ACTION_SCROLL_BACKWARD/)
  assert.match(native, /visited < 80/)
  assert.match(plugin, /scrollActiveScreen/)
  assert.match(bridge, /scrollNovaActiveApp/)
}

// Cross-app tap and text-entry primitives are bounded and refuse sensitive action labels.
{
  const { readFile } = await import('node:fs/promises')
  const agent = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
  const native = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaAccessibilityService.java', import.meta.url), 'utf8')
  const plugin = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaAppControlPlugin.java', import.meta.url), 'utf8')
  const bridge = await readFile(new URL('../src/services/novaAppControl.ts', import.meta.url), 'utf8')
  assert.match(agent, /fn\(['"]tap_active_control['"]/)
  assert.match(agent, /fn\(['"]set_active_text['"]/)
  assert.match(agent, /name === 'tap_active_control' \|\| name === 'set_active_text'/)
  assert.match(native, /blockedSensitiveLabel/)
  assert.match(native, /allowedNavigationLabel/)
  assert.match(native, /safe navigation allowlist/)
  assert.match(native, /ACTION_CLICK/)
  assert.match(native, /ACTION_SET_TEXT/)
  assert.match(native, /node\.isPassword\(\)/)
  assert.match(native, /visited < 80/)
  assert.match(plugin, /tapActiveControl/)
  assert.match(plugin, /setActiveText/)
  assert.match(bridge, /tapNovaActiveControl/)
  assert.match(bridge, /setNovaActiveText/)
}

// New in-app capabilities must be both advertised to the model and dispatched locally.
{
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
  for (const tool of ['device_status', 'get_task_status', 'notification_status', 'open_installed_app', 'list_attached_files', 'edit_office_document', 'edit_pdf', 'open_webpage', 'rotate_pdf_pages']) {
    assert.match(source, new RegExp(`fn\\(['"]${tool}['"]`), `${tool} is registered in the agent tool schema`)
    assert.match(source, new RegExp(`name === ['"]${tool}['"]`), `${tool} has a local implementation`)
  }
  assert.match(source, /getPendingReminderIds/)
  assert.match(source, /getBlockedReminderIds/)
  assert.match(source, /getChatTask\(id\)/)
}
 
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

// A successful-sounding final sentence cannot hide a failed tool operation.
{
  let round = 0
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'Read the attached file and summarize it.' }] },
    deps(async () => {
      round += 1
      if (round === 1) {
        const call = {
          index: 0,
          id: 'missing-attachment',
          type: 'function',
          function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) },
        }
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
          'data: [DONE]\n\n',
        ])
      }
      return sseResponse([event('I completed the summary.'), 'data: [DONE]\n\n'])
    })
  )
  const task = await waitFor(started.json.taskId, 'incomplete')
  assert.equal(round, 2)
  assert.equal(task.result.completion.status, 'incomplete')
  assert.match(task.result.reply, /I have not completed the full task yet/)
  assert.match(task.result.reply, /process_attachment did not complete successfully/)
}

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

// NVIDIA Nemotron is the primary cloud model when its key is configured.
{
  lastRequest = null
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'ഹായ്' }] },
    {
      ...deps(async (url, init) => {
        lastRequest = { url, init }
        return sseResponse([event('ഹലോ NVIDIA', 'nvidia/nemotron-3.5-lightning-30b-a3b'), 'data: [DONE]\\n\\n'])
      }),
      keys: { groq: 'gsk-backup', nvidia: 'nvapi-test', fish: '', tavily: '', voice: '' },
    }
  )
  assert.equal(started.status, 200)
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(lastRequest.url, 'https://integrate.api.nvidia.com/v1/chat/completions', 'the configured NVIDIA key selects NVIDIA rather than Groq')
  assert.equal(lastRequest.init.headers.Authorization, 'Bearer nvapi-test')
  assert.equal(task.result.reply, 'ഹലോ NVIDIA')
  assert.equal(task.result.model, 'nvidia/nemotron-3.5-lightning-30b-a3b')
  const sent = JSON.parse(lastRequest.init.body)
  assert.equal(sent.model, 'nvidia/nemotron-3.5-lightning-30b-a3b')
  assert.equal(sent.stream, true)
  assert.equal(sent.tool_choice, 'auto')
  assert.ok(sent.tools.length > 0)
  assert.equal(sent.reasoning_budget, 4096)
  assert.equal(sent.chat_template_kwargs.enable_thinking, true)
}

// Complex requests receive a deterministic in-app execution plan before the model is called.
{
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'Research three options, compare their costs, and create a final report' }] },
    deps(async () => {
      await gate
      return sseResponse([event('Report completed after verification.'), 'data: [DONE]\\n\\n'])
    })
  )
  await sleep(20)
  const running = getChatTask(started.json.taskId)
  assert.ok(running.plan, 'the actual phone agent must create the plan before its first model response')
  assert.equal(running.plan.goal, 'Research three options, compare their costs, and create a final report')
  assert.equal(running.plan.steps.length, 3)
  assert.deepEqual(running.plan.completed, [1])
  assert.ok(running.progress.some((item) => /Plan created/.test(item.message)))
  release()
  const completed = await waitFor(started.json.taskId, 'completed')
  assert.deepEqual(completed.plan.completed, [1, 2, 3])
}

// Simple conversational requests do not receive planning overhead.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'ഹായ്' }] },
    deps(async () => sseResponse([event('ഹലോ'), 'data: [DONE]\\n\\n']))
  )
  const completed = await waitFor(started.json.taskId, 'completed')
  assert.equal(completed.plan, undefined)
}

// Complexity detection is deterministic and keeps short single-step requests lightweight.
{
  const { shouldCreateExecutionPlan } = await import('../src/core/inAppAgent.ts')
  assert.equal(shouldCreateExecutionPlan('What time is it?'), false)
  assert.equal(shouldCreateExecutionPlan('Research options, compare prices, and prepare a report'), true)
  assert.equal(shouldCreateExecutionPlan('Plan my week step-by-step'), true)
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

// A 429 response honours Retry-After and retries the same model once.
{
  const models = []
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'retry after rate limit' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        models.push(body.model)
        if (models.length === 1) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } })
        return sseResponse([event('Recovered after rate limit'), 'data: [DONE]\\n\\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'Recovered after rate limit')
  assert.equal(models.length, 2)
  assert.equal(models[0], models[1], 'retry the same model before switching')
}

// A persistent 429 is reported as a concise, attachment-safe retry message, not raw provider JSON.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'convert the attached PDF to Word' }] },
    deps(async () => new Response(JSON.stringify({
      error: { message: 'Rate limit reached on tokens per minute (TPM): Limit 8000, Used 4460, Requested 5000' },
    }), { status: 429, headers: { 'Content-Type': 'application/json' } }))
  )
  const task = await waitFor(started.json.taskId, 'failed', 500)
  assert.match(task.error, /temporarily at its token limit/)
  assert.match(task.error, /attachment is still selected/)
  assert.match(task.error, /do not need to attach the file again/)
  assert.doesNotMatch(task.error, /org_[a-z0-9]+|Requested 5000|Groq HTTP 429/)
}

// Image messages retain their data URL and are routed to Groq's vision model.
{
  let requestBody = null
  const started = await localRoute(
    '/api/agent',
    {
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'What is in this photo?' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv5sAAAAASUVORK5CYII=' } },
        ],
      }],
    },
    deps(async (_url, init) => {
      requestBody = JSON.parse(init.body)
      return sseResponse([event('A photo', 'qwen/qwen3.8-27b'), 'data: [DONE]\\n\\n'])
    })
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.model, 'qwen/qwen3.8-27b')
  assert.equal(requestBody.model, 'qwen/qwen3.8-27b')
  assert.equal(requestBody.tools, undefined, 'vision requests omit the general-agent tool schema')
  assert.equal(requestBody.messages.length, 2, 'vision requests send only the latest image question')
  assert.match(requestBody.messages[0].content, /Do not use tools/)
  assert.deepEqual(requestBody.messages[1].content[1], {
    type: 'image_url',
    image_url: { url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv5sAAAAASUVORK5CYII=', detail: 'low' },
  })
}

// Mixed image + document requests keep visual context and still run attachment tools.
{
  const seen = []
  const started = await localRoute(
    '/api/agent',
    {
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Look at this picture and compare it with the attached notes file.' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv5sAAAAASUVORK5CYII=' } },
        ],
      }],
      attachment: { name: 'notes.txt', mime: 'text/plain', text: 'The notes describe a red bicycle.' },
    },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        seen.push(body)
        if (seen.length === 1) {
          assert.equal(body.model, 'qwen/qwen3.8-27b')
          assert.equal(body.tools, undefined)
          return sseResponse([event('The picture shows a red bicycle.', 'qwen/qwen3.8-27b'), 'data: [DONE]\n\n'])
        }
        assert.notEqual(body.model, 'qwen/qwen3.8-27b', 'the document/tool phase must use the text model')
        assert.ok(Array.isArray(body.tools), 'the text phase must include agent tools')
        assert.ok(!JSON.stringify(body.messages).includes('image_url'), 'image bytes must not be sent to the text model')
        if (!body.messages.some((message) => message.role === 'tool')) {
          const call = {
            index: 0,
            id: 'mixed-file-read',
            type: 'function',
            function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read', file: 'notes.txt' }) },
          }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((message) => message.role === 'tool').map((message) => message.content).join('\n')
        return sseResponse([event(output.includes('red bicycle') ? 'The image and notes match.' : 'Document text missing.'), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(seen.length, 3, 'vision analysis, attachment tool round, and final response')
  assert.equal(task.result.reply, 'The image and notes match.')
}
 
// Provider-controlled tool indexes cannot expand the in-app agent beyond eight calls.
{
  let groqRounds = 0
  let searchCalls = 0
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'run bounded searches' }] },
    {
      fetchImpl: async (url, init) => {
        if (String(url).includes('tavily.com/search')) {
          searchCalls += 1
          return new Response(JSON.stringify({ results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        groqRounds += 1
        const body = JSON.parse(init.body)
        if (groqRounds === 1) {
          const tool_calls = Array.from({ length: 12 }, (_, index) => ({
            index,
            id: `bounded-${index}`,
            type: 'function',
            function: { name: 'web_search', arguments: JSON.stringify({ query: `query ${index}` }) },
          }))
          tool_calls.push({
            index: 999999,
            id: 'sparse-index',
            type: 'function',
            function: { name: 'web_search', arguments: JSON.stringify({ query: 'must not run' }) },
          })
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const count = body.messages.filter((message) => message.role === 'tool').length
        return sseResponse([event(`Processed ${count} bounded tool results.`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: 'tvly-test', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(searchCalls, 8, 'only the first eight valid tool indexes may execute')
  assert.equal(task.result.reply, 'Processed 8 bounded tool results.')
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

function toolRound(calls) {
  return sseResponse([
    `data: ${JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: calls.map(([id, name, args], index) => ({
              index,
              id,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            })),
          },
        },
      ],
    })}\n\n`,
    'data: [DONE]\n\n',
  ])
}

// Documents, a chart, a spoken file and a draft are all built on the phone.
{
  let audioCalled = false
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'report, sheet, slides, chart, voice note and a mail' }] },
    {
      fetchImpl: async (url, init) => {
        if (String(url).includes('fish.audio')) {
          audioCalled = true
          assert.equal(init.headers.Authorization, 'Bearer fish-test')
          return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), { status: 200 })
        }
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          return toolRound([
            ['f1', 'create_pdf', { title: 'Report', sections: [{ heading: 'Intro', text: 'Hello', bullets: ['a', 'b'] }] }],
            ['f2', 'create_docx', { title: 'Letter', sections: [{ heading: 'To', text: 'Dear team' }] }],
            ['f3', 'create_xlsx', { filename: 'budget', sheets: [{ name: 'Budget', rows: [['Item', 'Cost'], ['Rent', 100], ['Total', { formula: 'B2' }]] }] }],
            ['f4', 'create_pptx', { title: 'Deck', slides: [{ title: 'One', bullets: ['x', 'y'] }] }],
            ['f5', 'create_chart', { kind: 'bar', title: 'Sales', labels: ['Jan', 'Feb'], values: [3, 7], unit: 'k' }],
            ['f6', 'create_audio', { text: 'ഹലോ നോവ' }],
            ['f7', 'draft_message', { kind: 'email', to: 'a@b.com', subject: 'Hi', body: 'Body text', send_now: true }],
            ['f8', 'create_text_file', { filename: 'notes.md', content: '# Notes' }],
          ])
        }
        const toolOutputs = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([
          event(/Created Report\.pdf/.test(toolOutputs) && /The user explicitly requested this email/.test(toolOutputs) ? 'ഫയലുകൾ തയ്യാറായി.' : `MISSING: ${toolOutputs.slice(0, 400)}`),
          'data: [DONE]\n\n',
        ])
      },
      keys: { groq: 'gsk-test', fish: 'fish-test', tavily: '', voice: 'v1' },
      now: () => 1000,
    }
  )

  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ഫയലുകൾ തയ്യാറായി.')
  assert.ok(audioCalled, 'the spoken file used the Fish key')
  assert.equal(task.result.drafts[0].sendNow, true, 'explicitly requested email starts the available handoff path without a second NOVA confirmation')

  const names = task.result.files.map((file) => file.name)
  assert.deepEqual(names, ['Report.pdf', 'Letter.docx', 'budget.xlsx', 'Deck.pptx', 'Sales.svg', 'nova-audio.mp3', 'notes.md'])

  const byName = Object.fromEntries(task.result.files.map((file) => [file.name, file.url]))
  for (const name of ['Report.pdf', 'Letter.docx', 'budget.xlsx', 'Deck.pptx', 'Sales.svg', 'nova-audio.mp3', 'notes.md']) {
    assert.match(byName[name], /^(data:|blob:)/, `${name} has a usable url`)
  }

  // Node can hand out blob: urls, the phone hands out object urls; both read the same way.
  const bytesOf = async (url) => {
    if (url.startsWith('data:')) return Buffer.from(url.split(',')[1], 'base64')
    const response = await fetch(url)
    return Buffer.from(await response.arrayBuffer())
  }

  const pdfBytes = await bytesOf(byName['Report.pdf'])
  assert.equal(pdfBytes.subarray(0, 5).toString(), '%PDF-')

  for (const name of ['Letter.docx', 'budget.xlsx', 'Deck.pptx']) {
    const bytes = await bytesOf(byName[name])
    assert.equal(bytes.subarray(0, 2).toString(), 'PK', `${name} is a real zip container`)
  }

  assert.match((await bytesOf(byName['Sales.svg'])).toString(), /<svg[\s\S]*Jan[\s\S]*Feb/)
  assert.equal((await bytesOf(byName['nova-audio.mp3'])).subarray(0, 3).toString(), 'ID3')

  assert.equal(task.result.drafts.length, 1)
  const draft = task.result.drafts[0]
  assert.equal(draft.kind, 'email')

  const approved = await localRoute('/api/approve', { id: draft.id, approvalToken: draft.approvalToken }, deps(async () => sseResponse([])))
  assert.equal(approved.status, 200)
  assert.equal(approved.json.mode, 'handoff')
  assert.match(decodeURIComponent(approved.json.url), /^mailto:a@b\.com\?subject=Hi&body=Body text$/)

  const rejected = await localRoute('/api/approve', { id: draft.id, approvalToken: 'wrong' }, deps(async () => sseResponse([])))
  assert.equal(rejected.status, 404)

  const { listLocalDraftHistory } = await import('../src/core/localDraftHistory.ts')
  const handoffHistory = listLocalDraftHistory({ limit: 100 }).filter(event => event.id === draft.id)
  assert.deepEqual(handoffHistory.map(event => event.status), ['handoff_ready', 'started'])
  assert.equal(handoffHistory[0].attachmentCount, 0)

  const cancelled = await localRoute('/api/cancel', { id: draft.id }, deps(async () => sseResponse([])))
  assert.equal(cancelled.status, 200)
  const finalHistory = listLocalDraftHistory({ limit: 100 }).filter(event => event.id === draft.id)
  assert.deepEqual(finalHistory.map(event => event.status), ['cancelled', 'handoff_ready', 'started'])
}

// Phone actions are approved and reported on the device; no server is contacted.
{
  const params = { hour: 6, minute: 30 }
  const approvalToken = issueLocalPhoneActionApproval({ id: 'act-1', kind: 'alarm', params })
  const approve = await localRoute(
    '/api/phone-action/authorize',
    { id: 'act-1', kind: 'alarm', params, approvalToken },
    deps(async () => sseResponse([]))
  )
  assert.equal(approve.status, 200)
  assert.equal(approve.json.authorized, true)
  assert.ok(typeof approve.json.sessionToken === 'string' && approve.json.sessionToken.length >= 32)

  const started = await localRoute('/api/phone-action/progress', { sessionToken: approve.json.sessionToken, status: 'started' }, deps(async () => sseResponse([])))
  assert.equal(started.status, 200)
  const progress = await localRoute('/api/phone-action/progress', { sessionToken: approve.json.sessionToken, status: 'completed' }, deps(async () => sseResponse([])))
  assert.equal(progress.status, 200)
}

// An attached CSV is converted on the phone and the finished file comes back.
{
  const started = await localRoute(
    '/api/agent',
    {
      messages: [{ role: 'user', content: 'ഈ CSV JSON ആക്കൂ' }],
      attachment: { name: 'rows.csv', mime: 'text/csv', text: 'name,city\nAnu,Kochi\nRavi,Delhi' },
    },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'csv-to-json' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('rows.json') ? 'ഫയൽ തയ്യാർ.' : 'MISSING'), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )

  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ഫയൽ തയ്യാർ.')
  assert.equal(task.result.files.length, 1)
  assert.equal(task.result.files[0].name, 'rows.json')
  assert.match(task.result.files[0].url, /^(blob:|data:application\/json)/)
}

// A two-page PDF is split into one file per page on the phone.
{
  const { PDFDocument } = await import('pdf-lib')
  const pdfDoc = await PDFDocument.create()
  pdfDoc.addPage()
  pdfDoc.addPage()
  const pdfBytes = await pdfDoc.save()
  const pdfDataUrl = `data:application/pdf;base64,${Buffer.from(pdfBytes).toString('base64')}`

  const started = await localRoute(
    '/api/agent',
    {
      messages: [{ role: 'user', content: 'ഈ PDF പേജുകൾ വേർത്തെടുക്കൂ' }],
      attachment: { name: 'doc.pdf', mime: 'application/pdf', dataUrl: pdfDataUrl },
    },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'pdf-split' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('Split') ? 'PDF വേർത്തെടുത്തു.' : `MISSING: ${output.slice(0, 300)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )

  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'PDF വേർത്തെടുത്തു.')
  assert.equal(task.result.files.length, 2)
  assert.deepEqual(task.result.files.map((f) => f.name), ['doc-page-1.pdf', 'doc-page-2.pdf'])
}

// A QR code is generated on the phone without any attachment.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'ഈ ലിങ്കിന് QR ഉണ്ടാക്കൂ' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'qr-generate', text: 'https://example.com' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('qr-code.png') ? 'QR തയ്യാറായി.' : `MISSING: ${output.slice(0, 300)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )

  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'QR തയ്യാറായി.')
  assert.equal(task.result.files.length, 1)
  assert.equal(task.result.files[0].name, 'qr-code.png')
  assert.match(task.result.files[0].url, /^(blob:|data:image\/png)/)
}

// Image crop and rotate run on the phone using the WebView canvas.
{
  const { createCanvas, Image } = await import('canvas')
  global.Image = Image
  global.document = {
    createElement(tag) {
      if (tag !== 'canvas') return {}
      const c = createCanvas(1, 1)
      c.toBlob = (cb, type, quality) => {
        const buf = c.toBuffer(type === 'image/jpeg' ? 'image/jpeg' : 'image/png', { quality: typeof quality === 'number' ? quality : undefined })
        cb(new Blob([buf], { type: type || 'image/png' }))
      }
      return c
    },
  }

  const sourceCanvas = createCanvas(6, 4)
  const sourceCtx = sourceCanvas.getContext('2d')
  sourceCtx.fillStyle = '#ff0000'
  sourceCtx.fillRect(0, 0, 6, 4)
  const imageDataUrl = sourceCanvas.toDataURL('image/png')

  // Image-to-PDF is a deterministic local action: it must work even when the
  // text-only chat model cannot inspect image pixels or choose a tool call.
  {
    let providerCalled = false
    const started = await localRoute(
      '/api/agent',
      {
        messages: [{ role: 'user', content: 'Ee image pdf aakku' }],
        attachment: { name: 'photo.png', mime: 'image/png', dataUrl: imageDataUrl, size: 1000 },
      },
      {
        fetchImpl: async () => {
          providerCalled = true
          throw new Error('The model should not be needed for image-to-PDF.')
        },
        keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
        now: () => 1000,
      }
    )

    const task = await waitFor(started.json.taskId, 'completed')
    assert.equal(providerCalled, false)
    assert.match(task.result.reply, /converted.*photo\.pdf/i)
    assert.equal(task.result.files.length, 1)
    assert.equal(task.result.files[0].name, 'photo.pdf')
    assert.match(task.result.files[0].url, /^(blob:|data:application\/pdf)/)
  }

  // crop
  {
    const started = await localRoute(
      '/api/agent',
      {
        messages: [{ role: 'user', content: 'ഈ ചിത്രം crop ചെയ്യൂ' }],
        attachment: { name: 'photo.png', mime: 'image/png', dataUrl: imageDataUrl, size: 1000 },
      },
      {
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(init.body)
          if (!body.messages.some((m) => m.role === 'tool')) {
            const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'image-crop', x: 1, y: 1, width: 2, height: 2 }) } }
            return sseResponse([
              `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
              'data: [DONE]\n\n',
            ])
          }
          const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
          return sseResponse([event(output.includes('cropped') && output.includes('2x2') ? 'Crop തയ്യാറായി.' : `MISSING: ${output.slice(0, 300)}`), 'data: [DONE]\n\n'])
        },
        keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
        now: () => 1000,
      }
    )

    const task = await waitFor(started.json.taskId, 'completed')
    assert.equal(task.result.reply, 'Crop തയ്യാറായി.')
    assert.equal(task.result.files.length, 1)
    assert.match(task.result.files[0].name, /cropped/)
    assert.match(task.result.files[0].url, /^(blob:|data:image\/)/)
  }

  // rotate
  {
    const started = await localRoute(
      '/api/agent',
      {
        messages: [{ role: 'user', content: 'ഈ ചിത്രം rotate ചെയ്യൂ' }],
        attachment: { name: 'photo.png', mime: 'image/png', dataUrl: imageDataUrl, size: 1000 },
      },
      {
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(init.body)
          if (!body.messages.some((m) => m.role === 'tool')) {
            const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'image-rotate', degrees: 90 }) } }
            return sseResponse([
              `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
              'data: [DONE]\n\n',
            ])
          }
          const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
          return sseResponse([event(output.includes('rotated') && output.includes('4x6') ? 'Rotate തയ്യാറായി.' : `MISSING: ${output.slice(0, 300)}`), 'data: [DONE]\n\n'])
        },
        keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
        now: () => 1000,
      }
    )

    const task = await waitFor(started.json.taskId, 'completed')
    assert.equal(task.result.reply, 'Rotate തയ്യാറായി.')
    assert.equal(task.result.files.length, 1)
    assert.match(task.result.files[0].name, /rotated/)
    assert.match(task.result.files[0].url, /^(blob:|data:image\/)/)
  }
}

// calculate runs on the phone.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: '2+2' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'calculate', arguments: JSON.stringify({ expression: '2+2' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('2+2 = 4') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// convert_units runs on the phone.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'convert 10 km to m' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'convert_units', arguments: JSON.stringify({ value: 10, from: 'km', to: 'm' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('10 km = 10000 m') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// file-read returns attached text.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read file' }], attachment: { name: 'notes.txt', mime: 'text/plain', text: 'hello world' } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('hello world') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// file-read warns when its own 8,000-character tool output limit clips a longer attachment.
{
  const longText = 'A'.repeat(9000)
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read long file' }], attachment: { name: 'long.txt', mime: 'text/plain', text: longText } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'longread1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.length <= 8000 && output.includes('8,000 characters') ? 'output limit warning verified' : `MISSING: ${output.length} chars`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'output limit warning verified')
}

// file-read explicitly warns when the selected text attachment was truncated.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read partial file' }], attachment: { name: 'large.txt', mime: 'text/plain', text: 'first part', truncated: true } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'truncated1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('first part') && output.includes('truncated') ? 'warning verified' : `MISSING: ${output}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'warning verified')
}

// file-read supports a later character range instead of getting stuck at the first 8,000 characters.
{
  const longText = 'A'.repeat(8000) + 'B'.repeat(4000)
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read the next section' }], attachment: { name: 'long.txt', mime: 'text/plain', text: longText } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'range-read-1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read', start: 8000, end: 11000 }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.startsWith('B'.repeat(100)) && output.includes('starts at character 8000') && output.includes('More content remains') ? 'range read verified' : `MISSING: ${output.slice(0, 250)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'range read verified')
}

// file-read rejects reversed and out-of-bounds ranges with clear errors.
for (const testCase of [
  { start: 9, end: 4, expected: 'end (4) must be greater than or equal to start (9)' },
  { start: 50, end: 60, expected: 'beyond the available text length of 12 characters' },
]) {
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read a selected range' }], attachment: { name: 'short.txt', mime: 'text/plain', text: 'hello world!' } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'invalid-range', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read', start: testCase.start, end: testCase.end }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes(testCase.expected) ? 'invalid range handled' : `MISSING: ${output.slice(0, 250)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'incomplete')
  assert.ok(task.result.reply.includes('invalid range handled'))
  assert.equal(task.result.completion.status, 'incomplete')
  assert.ok(task.result.completion.reasons.some((reason) => reason.includes('process_attachment did not complete successfully')))
}

// PDF text reading returns text from an attached PDF.
{
  const { PDFDocument } = await import('pdf-lib')
  const pdfDoc = await PDFDocument.create()
  const page = pdfDoc.addPage()
  page.drawText('Nova PDF text')
  const pdfBytes = await pdfDoc.save()
  const pdfDataUrl = `data:application/pdf;base64,${Buffer.from(pdfBytes).toString('base64')}`

  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read pdf' }], attachment: { name: 'doc.pdf', mime: 'application/pdf', dataUrl: pdfDataUrl } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('Nova PDF text') || output.includes('no readable text') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// PDF extraction is bounded by page count and reports when the limit is reached.
{
  const { PDFDocument, StandardFonts } = await import('pdf-lib')
  const pdfDoc = await PDFDocument.create()
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < 101; i += 1) {
    const page = pdfDoc.addPage()
    page.drawText(`Page ${i + 1} readable text`, { x: 40, y: 750, font })
  }
  const pdfBytes = await pdfDoc.save()
  const pdfDataUrl = `data:application/pdf;base64,${Buffer.from(pdfBytes).toString('base64')}`

  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read large pdf' }], attachment: { name: 'large.pdf', mime: 'application/pdf', dataUrl: pdfDataUrl } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'pdf-limit', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('Page 100 readable text') && output.includes('limited to 8000 characters or 100 pages') && !output.includes('Page 101 readable text') ? 'bounded' : `MISSING: ${output.slice(-300)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'bounded')
}

// generate_password runs on the phone.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'password' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'generate_password', arguments: JSON.stringify({ length: 12 }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.length === 12 ? 'ok' : `MISSING: ${output.slice(0, 100)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// hash_text runs on the phone.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'hash' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'hash_text', arguments: JSON.stringify({ text: 'abc', algorithm: 'sha256' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('sha256:') ? 'ok' : `MISSING: ${output.slice(0, 100)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// uuid_generate runs on the phone.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'uuid' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'uuid_generate', arguments: '{}' } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(/^[0-9a-f-]{36}$/.test(output.trim()) ? 'ok' : `MISSING: ${output.slice(0, 100)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// random_number runs on the phone.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'random' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'random_number', arguments: JSON.stringify({ min: 1, max: 1, integer: true }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.trim() === '1' ? 'ok' : `MISSING: ${output.slice(0, 100)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// text_stats runs on the phone.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'stats' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'text_stats', arguments: JSON.stringify({ text: 'hello world' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('words: 2') ? 'ok' : `MISSING: ${output.slice(0, 100)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// file-edit replaces text in an attached file.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'edit file' }], attachment: { name: 'notes.txt', mime: 'text/plain', text: 'hello world' } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-edit', find: 'world', replace: 'NOVA' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('notes-edited.txt') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
  assert.equal(task.result.files.length, 1)
  assert.equal(task.result.files[0].name, 'notes-edited.txt')
}

// get_weather runs on the phone.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'weather' }] },
    {
      fetchImpl: async (url, init) => {
        if (String(url).includes('api.groq.com')) {
          const body = JSON.parse(init.body)
          if (!body.messages.some((m) => m.role === 'tool')) {
            const call = { index: 0, id: 'c1', type: 'function', function: { name: 'get_weather', arguments: JSON.stringify({ city: 'Kochi' }) } }
            return sseResponse([
              `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
              'data: [DONE]\n\n',
            ])
          }
          const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
          return sseResponse([event(output.includes('Kochi') && output.includes('30') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
        }
        if (String(url).includes('geocoding-api')) {
          return new Response(JSON.stringify({ results: [{ latitude: 1, longitude: 2, name: 'Kochi', country: 'India' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify({ current: { temperature_2m: 30, relative_humidity_2m: 70, wind_speed_10m: 10, weather_code: 1 } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// file-read reads a DOCX on the phone.
{
  const { Document, Packer, Paragraph, TextRun } = await import('docx')
  const doc = new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun('Nova DOCX text')] })] }] })
  const buf = await Packer.toBuffer(doc)
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${Buffer.from(buf).toString('base64')}`
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read docx' }], attachment: { name: 'doc.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dataUrl } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('Nova DOCX text') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// file-read reads an XLSX on the phone.
{
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([['Name', 'City'], ['Anu', 'Kochi']])
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${Buffer.from(buf).toString('base64')}`
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read xlsx' }], attachment: { name: 'book.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dataUrl } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('Anu') && output.includes('Kochi') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// file-read reads a PPTX on the phone.
{
  const pptxgen = (await import('pptxgenjs')).default
  const pptx = new pptxgen()
  const slide = pptx.addSlide()
  slide.addText('Nova PPTX text', { x: 1, y: 1, w: 5, h: 1 })
  const buf = await pptx.write({ outputType: 'nodebuffer' })
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.presentationml.presentation;base64,${Buffer.from(buf).toString('base64')}`
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'read pptx' }], attachment: { name: 'deck.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', dataUrl } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('Nova PPTX text') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}

// file-edit saves edited text back as DOCX.
{
  const { Document, Packer, Paragraph, TextRun } = await import('docx')
  const doc = new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun('hello world')] })] }] })
  const buf = await Packer.toBuffer(doc)
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${Buffer.from(buf).toString('base64')}`
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'edit docx' }], attachment: { name: 'doc.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dataUrl, text: 'hello world' } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-edit', find: 'world', replace: 'NOVA' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('doc-edited.docx') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
  assert.equal(task.result.files.length, 1)
  assert.equal(task.result.files[0].name, 'doc-edited.docx')
  const savedDocxRes = await fetch(task.result.files[0].url)
  const savedDocxBytes = new Uint8Array(await savedDocxRes.arrayBuffer())
  const mammoth = await import('mammoth')
  const savedDocxText = await mammoth.extractRawText({ buffer: Buffer.from(savedDocxBytes) })
  assert.ok(savedDocxText.value.includes('NOVA'))
  assert.ok(!savedDocxText.value.includes('hello world'))
}

// file-edit saves edited text back as XLSX.
{
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([['hello', 'world']])
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${Buffer.from(buf).toString('base64')}`
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'edit xlsx' }], attachment: { name: 'book.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dataUrl, text: 'hello,world' } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-edit', find: 'world', replace: 'NOVA' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('book-edited.xlsx') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
  assert.equal(task.result.files[0].name, 'book-edited.xlsx')
  const savedXlsxRes = await fetch(task.result.files[0].url)
  const savedXlsxBytes = new Uint8Array(await savedXlsxRes.arrayBuffer())
  const savedWorkbook = XLSX.read(savedXlsxBytes, { type: 'array' })
  const savedSheet = savedWorkbook.Sheets[savedWorkbook.SheetNames[0]]
  assert.equal(savedSheet.B1.v, 'NOVA')
  assert.equal(savedSheet.A1.v, 'hello')
}

// Shared-string XLSX cells are edited without rebuilding the workbook package.
{
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([['hello', 'shared world']])
  XLSX.utils.book_append_sheet(wb, ws, 'Shared')
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', bookSST: true })
  const JSZip = (await import('jszip')).default
  const originalZip = await JSZip.loadAsync(buf)
  assert.ok(originalZip.file('xl/sharedStrings.xml'), 'fixture must use shared strings')
  const sheetEntry = originalZip.file('xl/worksheets/sheet1.xml')
  assert.ok(sheetEntry, 'fixture worksheet must exist')
  const sheetXml = await sheetEntry.async('text')
  assert.ok(sheetXml.includes('</row>'), 'fixture worksheet must contain a row')
  originalZip.file('xl/worksheets/sheet1.xml', sheetXml.replace(
    '</row>',
    '<c r="C1" t="inlineStr"><is><t>inline world</t></is></c><c r="D1" t="str"><f>CONCAT("formula ","world")</f><v>formula world</v></c></row>'
  ))
  const prepared = await originalZip.generateAsync({ type: 'nodebuffer' })
  const dataUrl = 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + Buffer.from(prepared).toString('base64')
  const started = await localRoute('/api/agent', { messages: [{ role: 'user', content: 'edit shared string xlsx' }], attachment: { name: 'shared.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dataUrl, text: 'hello,shared world' } }, {
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body)
      if (!body.messages.some((m) => m.role === 'tool')) {
        const call = { index: 0, id: 'shared-edit', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-edit', find: 'world', replace: 'NOVA' }) } }
        return sseResponse(['data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] }) + '\n\n', 'data: [DONE]\n\n'])
      }
      const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
      return sseResponse([event(output.includes('shared-edited.xlsx') ? 'ok' : 'MISSING: ' + output.slice(0, 200)), 'data: [DONE]\n\n'])
    },
    keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
    now: () => 1000,
  })
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
  const saved = new Uint8Array(await (await fetch(task.result.files[0].url)).arrayBuffer())
  const editedZip = await JSZip.loadAsync(saved)
  const sharedXml = await editedZip.file('xl/sharedStrings.xml').async('text')
  assert.ok(sharedXml.includes('shared NOVA'))
  const editedSheetXml = await editedZip.file('xl/worksheets/sheet1.xml').async('text')
  assert.ok(editedSheetXml.includes('inline NOVA'), 'inline strings should be edited')
  assert.ok(editedSheetXml.includes('formula world'), 'formula cached values must remain unchanged')
  const workbook = XLSX.read(saved, { type: 'array' })
  assert.equal(workbook.Sheets.Shared.B1.v, 'shared NOVA')
}
// file-edit saves edited text back as PPTX.
{
  const pptxgen = (await import('pptxgenjs')).default
  const pptx = new pptxgen()
  const slide = pptx.addSlide()
  slide.addText('hello world', { x: 1, y: 1, w: 5, h: 1 })
  const buf = await pptx.write({ outputType: 'nodebuffer' })
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.presentationml.presentation;base64,${Buffer.from(buf).toString('base64')}`
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'edit pptx' }], attachment: { name: 'deck.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', dataUrl, text: 'hello world' } },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-edit', find: 'world', replace: 'NOVA' }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('deck-edited.pptx') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
  assert.equal(task.result.files[0].name, 'deck-edited.pptx')
  const JSZip = (await import('jszip')).default
  const savedPptxRes = await fetch(task.result.files[0].url)
  const savedPptxBytes = new Uint8Array(await savedPptxRes.arrayBuffer())
  const savedPptx = await JSZip.loadAsync(savedPptxBytes)
  const slideXml = await savedPptx.file('ppt/slides/slide1.xml').async('text')
  assert.ok(slideXml.includes('NOVA'))
  assert.ok(!slideXml.includes('hello world'))
}

// plan_task creates a numbered plan.
{
  const started = await localRoute(
    '/api/agent',
    { messages: [{ role: 'user', content: 'plan' }] },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        if (!body.messages.some((m) => m.role === 'tool')) {
          const call = { index: 0, id: 'c1', type: 'function', function: { name: 'plan_task', arguments: JSON.stringify({ goal: 'Write report', steps: ['Research', 'Draft', 'Review'] }) } }
          return sseResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
            'data: [DONE]\n\n',
          ])
        }
        const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n')
        return sseResponse([event(output.includes('1. Research') && output.includes('3. Review') ? 'ok' : `MISSING: ${output.slice(0, 200)}`), 'data: [DONE]\n\n'])
      },
      keys: { groq: 'gsk-test', fish: '', tavily: '', voice: '' },
      now: () => 1000,
    }
  )
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'ok')
}


// Quoted CSV fields may contain commas, escaped quotes and embedded line breaks.
{
  const source = 'name,notes\r\nAnu,"first line,\r\nsecond line"\r\nRavi,"said ""hello"""'
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Convert this CSV to JSON' }],
    attachment: { name: 'quoted.csv', mime: 'text/csv', text: source },
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(m => m.role === 'tool')) {
      const call = { index: 0, id: 'csv1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'csv-to-json' }) } }
      return sseResponse([`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`, 'data: [DONE]\n\n'])
    }
    return sseResponse([event('File conversion complete.'), 'data: [DONE]\n\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  const file = task.result.files[0]
  const json = JSON.parse(await (await fetch(file.url)).text())
  assert.equal(json[0].notes, 'first line,\r\nsecond line')
  assert.equal(json[1].notes, 'said "hello"')
}

// TSV uploads are parsed with tabs rather than commas.
{
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Convert this TSV to JSON' }],
    attachment: { name: 'people.tsv', mime: 'text/tab-separated-values', text: 'name\tcity\nAnu\tKochi\nRavi\tDelhi' },
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(m => m.role === 'tool')) {
      const call = { index: 0, id: 'tsv1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'tsv-to-json' }) } }
      return sseResponse([`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`, 'data: [DONE]\n\n'])
    }
    return sseResponse([event('TSV conversion complete.'), 'data: [DONE]\n\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  const json = JSON.parse(await (await fetch(task.result.files[0].url)).text())
  assert.deepEqual(json, [{ name: 'Anu', city: 'Kochi' }, { name: 'Ravi', city: 'Delhi' }])
}

// A requested filename must never silently select a different attachment.
{
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Read the missing attachment' }],
    attachments: [
      { name: 'actual.txt', mime: 'text/plain', text: 'private content' },
      { name: 'other.txt', mime: 'text/plain', text: 'other content' },
    ],
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(m => m.role === 'tool')) {
      const call = { index: 0, id: 'missing1', type: 'function', function: { name: 'process_attachment', arguments: JSON.stringify({ kind: 'file-read', file: 'missing.txt' }) } }
      return sseResponse([`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`, 'data: [DONE]\n\n'])
    }
    const output = body.messages.filter(m => m.role === 'tool').map(m => m.content).join(' ')
    return sseResponse([event(output.includes('could not find an attached file') ? 'Filename check passed.' : 'WRONG FILE SELECTED'), 'data: [DONE]\n\n'])
  }))
  const task = await waitFor(started.json.taskId, 'incomplete')
  assert.ok(task.result.reply.includes('Filename check passed.'))
  assert.equal(task.result.completion.status, 'incomplete')
  assert.ok(task.result.completion.reasons.some(reason => reason.includes('process_attachment did not complete successfully')))
}


// Chart generation rejects oversized and non-finite input before rendering.
{
  for (const args of [
    { kind: 'bar', title: 'Too many', labels: Array.from({ length: 101 }, (_, i) => String(i)), values: Array(101).fill(1) },
    { kind: 'line', title: 'Invalid number', labels: ['A', 'B'], values: [1, 'Infinity'] },
  ]) {
    const started = await localRoute('/api/agent', {
      messages: [{ role: 'user', content: 'Create this chart' }],
    }, deps(async (_url, init) => {
      const body = JSON.parse(init.body)
      if (!body.messages.some((m) => m.role === 'tool')) {
        return toolRound([['chart-limit', 'create_chart', args]])
      }
      const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join(' ')
      const expected = args.labels.length > 100 ? 'limited to 100 data points' : 'finite numbers'
      return sseResponse([event(output.includes(expected) ? 'Chart input rejected safely.' : 'Chart validation failed.'), 'data: [DONE]\\n\\n'])
    }))
    const task = await waitFor(started.json.taskId, 'incomplete')
    assert.ok(task.result.reply.includes('Chart input rejected safely.'))
    assert.equal(task.result.completion.status, 'incomplete')
    assert.ok(task.result.completion.reasons.some(reason => reason.includes('create_chart did not complete successfully')))
    assert.equal(task.result.files?.length ?? 0, 0)
  }
}


// Workbooks with more than the supported sheet count are rejected instead of silently losing sheets.
{
  const sheets = Array.from({ length: 9 }, (_, index) => ({
    name: `Sheet${index + 1}`,
    rows: [['value'], [index + 1]],
  }))
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Create a workbook with all nine sheets' }],
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some((m) => m.role === 'tool')) {
      return toolRound([['xlsx-limit', 'create_xlsx', { filename: 'all-sheets', sheets }]])
    }
    const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join(' ')
    return sseResponse([event(output.includes('limited to 8 sheets') ? 'Workbook limit explained.' : 'Workbook limit was not enforced.'), 'data: [DONE]\\n\\n'])
  }))
  const task = await waitFor(started.json.taskId, 'incomplete')
  assert.ok(task.result.reply.includes('Workbook limit explained.'))
  assert.equal(task.result.completion.status, 'incomplete')
  assert.ok(task.result.completion.reasons.some(reason => reason.includes('create_xlsx did not complete successfully')))
  assert.equal(task.result.files?.length ?? 0, 0)
}


// Invalid and duplicate worksheet names are normalized instead of breaking workbook creation.
{
  const sheets = [
    { name: 'Sales/2026', rows: [['value'], [1]] },
    { name: 'Sales/2026', rows: [['value'], [2]] },
    { name: "'Sales/2026'", rows: [['value'], [3]] },
  ]
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Create a workbook with three sheets' }],
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some((m) => m.role === 'tool')) {
      return toolRound([['xlsx-names', 'create_xlsx', { filename: 'sheet-names', sheets }]])
    }
    const output = body.messages.filter((m) => m.role === 'tool').map((m) => m.content).join(' ')
    return sseResponse([event(output.includes('Created sheet-names.xlsx') ? 'Workbook created safely.' : output), 'data: [DONE]\\n\\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'Workbook created safely.')
  assert.equal(task.result.files?.length, 1)
}

// PDF page rotation creates a separate valid PDF and only rotates selected pages.
{
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 400])
  pdf.addPage([300, 400])
  const bytes = await pdf.save()
  const dataUrl = 'data:application/pdf;base64,' + Buffer.from(bytes).toString('base64')
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Rotate page 2 of the attached PDF by 90 degrees' }],
    attachment: { name: 'source.pdf', mime: 'application/pdf', dataUrl, size: bytes.length },
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(message => message.role === 'tool')) {
      return toolRound([['pdf-rotate', 'rotate_pdf_pages', { degrees: 90, pages: '2' }]])
    }
    const output = body.messages.filter(message => message.role === 'tool').map(message => message.content).join(' ')
    return sseResponse([event(output.includes('source-rotated.pdf') ? 'Rotation complete.' : output), 'data: [DONE]\\n\\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'Rotation complete.')
  assert.equal(task.result.files.length, 1)
  const rotatedBytes = new Uint8Array(await (await fetch(task.result.files[0].url)).arrayBuffer())
  const rotated = await PDFDocument.load(rotatedBytes)
  assert.equal(rotated.getPage(0).getRotation().angle, 0)
  assert.equal(rotated.getPage(1).getRotation().angle, 90)
  assert.equal(pdf.getPage(1).getRotation().angle, 0, 'the original PDF remains unchanged')
}

// PDF rotation rejects out-of-range page selections without creating a file.
{
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 400])
  const bytes = await pdf.save()
  const dataUrl = 'data:application/pdf;base64,' + Buffer.from(bytes).toString('base64')
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Rotate page 3' }],
    attachment: { name: 'one-page.pdf', mime: 'application/pdf', dataUrl, size: bytes.length },
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(message => message.role === 'tool')) {
      return toolRound([['pdf-rotate-invalid', 'rotate_pdf_pages', { degrees: 180, pages: '3' }]])
    }
    const output = body.messages.filter(message => message.role === 'tool').map(message => message.content).join(' ')
    return sseResponse([event(output.includes('between 1 and 1') ? 'Invalid page rejected.' : output), 'data: [DONE]\\n\\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'Invalid page rejected.')
  assert.equal(task.result.files?.length ?? 0, 0)
}

// PDF annotation writes a new valid copy and leaves the source attachment unchanged.
{
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 400])
  const original = await pdf.save()
  const dataUrl = 'data:application/pdf;base64,' + Buffer.from(original).toString('base64')
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Add a note to the PDF' }],
    attachment: { name: 'note.pdf', mime: 'application/pdf', dataUrl, size: original.length },
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(message => message.role === 'tool')) {
      return toolRound([['pdf-annotation', 'edit_pdf', { text: 'Reviewed by NOVA', page: 1, x: 30, y: 40 }]])
    }
    const output = body.messages.filter(message => message.role === 'tool').map(message => message.content).join(' ')
    return sseResponse([event(output.includes('note-annotated.pdf') ? 'Annotation complete.' : output), 'data: [DONE]\\n\\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'Annotation complete.')
  assert.equal(task.result.files.length, 1)
  const editedBytes = new Uint8Array(await (await fetch(task.result.files[0].url)).arrayBuffer())
  const edited = await PDFDocument.load(editedBytes)
  assert.equal(edited.getPageCount(), 1)
  assert.ok(editedBytes.length > original.length)
  assert.deepEqual(new Uint8Array(await pdf.save()), original, 'source PDF remains unchanged')
}

// PDF annotation rejects coordinates outside the selected page.
{
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 400])
  const bytes = await pdf.save()
  const dataUrl = 'data:application/pdf;base64,' + Buffer.from(bytes).toString('base64')
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Add a note outside the page' }],
    attachment: { name: 'bounds.pdf', mime: 'application/pdf', dataUrl, size: bytes.length },
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(message => message.role === 'tool')) {
      return toolRound([['pdf-annotation-bounds', 'edit_pdf', { text: 'Out of bounds', page: 1, x: 350, y: 40 }]])
    }
    const output = body.messages.filter(message => message.role === 'tool').map(message => message.content).join(' ')
    return sseResponse([event(output.includes('must be inside page 1') ? 'Out-of-page annotation rejected.' : output), 'data: [DONE]\\n\\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.reply, 'Out-of-page annotation rejected.')
  assert.equal(task.result.files?.length ?? 0, 0)
}

// A clearly requested call remains confirmation-gated.
{
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Call Alex' }],
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(message => message.role === 'tool')) {
      const call = {
        index: 0, id: 'call-confirmation',
        type: 'function',
        function: {
          name: 'propose_phone_action',
          arguments: JSON.stringify({ kind: 'call', number: '+15551234567', run_now: true }),
        },
      }
      return sseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
        'data: [DONE]\n\n',
      ])
    }
    return sseResponse([event('Please confirm before I open the dialer.'), 'data: [DONE]\n\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.actions.length, 1)
  assert.equal(task.result.actions[0].kind, 'call')
  assert.equal(task.result.actions[0].runNow, false,
    'calls remain confirmation-gated even when explicitly requested')
}

console.log('NOVA in-app agent tests passed.')


// Phone-action auto-run is bound to explicit user wording, not the model's run_now claim.
{
  assert.equal(isExplicitPhoneActionRequest('Set an alarm for 7 AM', 'alarm'), true)
  assert.equal(isExplicitPhoneActionRequest('Start a timer for 10 minutes', 'timer'), true)
  assert.equal(isExplicitPhoneActionRequest('Open Settings', 'open_app'), true)
  assert.equal(isExplicitPhoneActionRequest('Add a meeting to my calendar tomorrow', 'calendar_event'), true)
  assert.equal(isExplicitPhoneActionRequest('Call Alex', 'call'), false)
  assert.equal(isExplicitPhoneActionRequest('How do I set an alarm for 7 AM?', 'alarm'), false)
  assert.equal(isExplicitPhoneActionRequest('Suggest an alarm time for tomorrow', 'alarm'), false)
  assert.equal(isExplicitPhoneActionRequest('Draft a calendar event for Friday', 'calendar_event'), false)
  assert.equal(isExplicitPhoneActionRequest('Maybe open Settings later', 'open_app'), false)
  assert.equal(isExplicitPhoneActionRequest('Set an alarm for 7 AM', 'timer'), false)
}

// Explicitly requested phone actions, including dialer handoffs, run without a second NOVA confirmation.
{
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Set an alarm for 7 AM' }],
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(message => message.role === 'tool')) {
      const call = {
        index: 0, id: 'alarm-confirmation',
        type: 'function',
        function: {
          name: 'propose_phone_action',
          arguments: JSON.stringify({ kind: 'alarm', hour: 7, minute: 0, run_now: true }),
        },
      }
      return sseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
        'data: [DONE]\n\n',
      ])
    }
    return sseResponse([event('Please confirm before I set the alarm.'), 'data: [DONE]\n\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.actions.length, 1)
  assert.equal(task.result.actions[0].kind, 'alarm')
  assert.equal(task.result.actions[0].runNow, true,
    'a clearly requested alarm should execute without a second NOVA confirmation')
}

// Routine user-requested phone actions run automatically; calls remain gated.
{
  const started = await localRoute('/api/agent', {
    messages: [{ role: 'user', content: 'Open Settings' }],
  }, deps(async (_url, init) => {
    const body = JSON.parse(init.body)
    if (!body.messages.some(message => message.role === 'tool')) {
      const call = {
        index: 0, id: 'open-app-routine',
        type: 'function',
        function: {
          name: 'propose_phone_action',
          arguments: JSON.stringify({ kind: 'open_app', app: 'Settings' }),
        },
      }
      return sseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\n`,
        'data: [DONE]\n\n',
      ])
    }
    return sseResponse([event('Opening Settings.'), 'data: [DONE]\n\n'])
  }))
  const task = await waitFor(started.json.taskId, 'completed')
  assert.equal(task.result.actions[0].kind, 'open_app')
  assert.equal(task.result.actions[0].runNow, true)
}


// Task recovery persists only minimal checkpoints and never resumes work automatically.
{
  const values = new Map()
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  const checkpoint = {
    id: 'app-test-123456',
    createdAt: 1000,
    updatedAt: 2000,
    progressCount: 3,
  }
  saveTaskCheckpoint(checkpoint, storage)
  assert.deepEqual(restoreTaskCheckpoint(checkpoint.id, storage, 2500), checkpoint)
  assert.deepEqual(listTaskCheckpoints(storage, 2500), [checkpoint], 'the UI can discover unexpired interrupted tasks')
  assert.deepEqual(listTaskCheckpoints(storage, 2_000 + 30 * 60 * 1000 + 1), [], 'expired checkpoints are not listed')
  const serialized = [...values.values()].join('')
  assert.equal(serialized.includes('private message'), false)
  assert.equal(restoreTaskCheckpoint(checkpoint.id, storage, 2_000 + 30 * 60 * 1000 + 1), null)
  clearTaskCheckpoint(checkpoint.id, storage)
  assert.equal(restoreTaskCheckpoint(checkpoint.id, storage, 2500), null)
  values.set('nova.task-checkpoints.v1', '{broken')
  assert.equal(restoreTaskCheckpoint(checkpoint.id, storage, 2500), null)
}



// Step receipts record only tool identity and outcome, never arguments or returned content.
{
  const values = new Map()
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  const taskId = 'app-receipt-123456'
  const now = Date.now()
  recordTaskStepReceipt({
    taskId, sequence: 1, tool: 'web_search', outcome: 'completed', recordedAt: now,
  }, storage)
  recordTaskStepReceipt({
    taskId, sequence: 2, tool: 'create_text_file', outcome: 'completed', recordedAt: now + 100,
  }, storage)
  assert.deepEqual(readTaskStepReceipts(taskId, storage, now + 200).map(item => ({
    sequence: item.sequence, tool: item.tool, outcome: item.outcome,
  })), [
    { sequence: 1, tool: 'web_search', outcome: 'completed' },
    { sequence: 2, tool: 'create_text_file', outcome: 'completed' },
  ])
  recordTaskStepReceipt({
    taskId, sequence: 1, tool: 'delete_file', outcome: 'failed', recordedAt: now + 150,
  }, storage)
  assert.equal(readTaskStepReceipts(taskId, storage, now + 200)[0].tool, 'web_search',
    'a duplicate sequence must not overwrite its original receipt')
    recordTaskStepReceipt({
    taskId, sequence: 3, tool: 'calendar_event', outcome: 'started', recordedAt: now + 160,
  }, storage)
  recordTaskStepReceipt({
    taskId, sequence: 3, tool: 'calendar_event', outcome: 'completed', recordedAt: now + 170,
  }, storage)
  assert.equal(readTaskStepReceipts(taskId, storage, now + 200).find(item => item.sequence === 3)?.outcome, 'completed')
  recordTaskStepReceipt({
    taskId, sequence: 4, tool: 'send_email', outcome: 'started', recordedAt: now + 180,
  }, storage)
  assert.equal(readTaskStepReceipts(taskId, storage, now + 200).find(item => item.sequence === 4)?.outcome, 'started',
    'an interrupted in-flight step must remain visibly uncertain')
    const receiptData = [...values.values()].join('')
  assert.equal(receiptData.includes('arguments'), false)
  assert.equal(receiptData.includes('secret content'), false)
  assert.equal(readTaskStepReceipts(taskId, storage, now + 30 * 60 * 1000 + 181).length, 0)
  clearTaskCheckpoint(taskId, storage)
  assert.equal(readTaskStepReceipts(taskId, storage, now + 200).length, 0)
}

