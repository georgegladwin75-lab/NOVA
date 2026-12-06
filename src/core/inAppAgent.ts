/**
 * The chat agent loop that used to live in server/agent.js, running inside the app.
 *
 * The client still starts a task and polls it, so the UI code is unchanged; this
 * module answers those two routes on the phone, calls Groq, runs tool rounds
 * (web search, page reading, result cards, phone actions) and streams the reply
 * into the task's partial text so speech can start before the answer is finished.
 */
import {
  audioFile,
  chartFile,
  docxFile,
  pdfFile,
  pptxFile,
  textFile,
  xlsxFile,
  type LocalFile,
} from './inAppFiles.ts'

export type ChatTaskStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export type LocalDraft = {
  id: string
  kind: 'email' | 'sms' | 'whatsapp'
  to: string
  subject: string
  body: string
  attachments?: string[]
  approvalToken: string
}

const drafts = new Map<string, LocalDraft>()

export function getLocalDraft(id: string): LocalDraft | null {
  return drafts.get(id) ?? null
}

export type LocalCard = {
  type: 'text' | 'list' | 'steps' | 'chart' | 'stat'
  title: string
  body: string
  items?: string[]
  data?: { label: string; value: number }[]
  unit?: string
  image?: string
  links?: { title: string; url: string }[]
}

export type LocalPhoneAction = {
  id: string
  kind: 'alarm' | 'timer' | 'calendar_event' | 'open_app' | 'call'
  summary: string
  params: Record<string, unknown>
  approvalToken: string
}

export type ChatTask = {
  id: string
  status: ChatTaskStatus
  partial: string
  progress: { message: string }[]
  result?: {
    reply: string
    model: string
    cards?: LocalCard[]
    actions?: LocalPhoneAction[]
    sources?: { title: string; url: string }[]
    files?: LocalFile[]
    drafts?: LocalDraft[]
  }
  error?: string
  createdAt: number
}

const TASK_TTL_MS = 30 * 60 * 1000
const MAX_TASKS = 50
const MAX_TOOL_ROUNDS = 4
const DEFAULT_MODEL = 'openai/gpt-oss-120b'
const FALLBACK_MODEL = 'openai/gpt-oss-20b'
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
const TAVILY_SEARCH = 'https://api.tavily.com/search'
const TAVILY_EXTRACT = 'https://api.tavily.com/extract'

const tasks = new Map<string, ChatTask>()
const controllers = new Map<string, AbortController>()

const SYSTEM_PROMPT = [
  'You are NOVA, the user\'s own AI assistant, like JARVIS: capable, direct and calm.',
  'You run inside the user\'s Android app, so you can act on their phone, search the web and show result cards.',
  'Reply in the same language the user writes in (Malayalam for Malayalam). Be concrete and short; never repeat the greeting.',
  'Use web_search for anything current or factual you are not sure about, and open pages with fetch_url when a snippet is not enough.',
  'Use show_cards when the answer is a list of results, steps or numbers; keep the spoken reply to the main point.',
  'Use propose_phone_action to prepare an alarm, timer, calendar event, app open or call. It never runs by itself: the app asks the user first.',
  'Use jellykit for file jobs you cannot do here (merge or split a PDF, compress or convert an image, format JSON, make a QR code, convert units): it shows a one-tap link to the Jellykit toolbox.',
  'Never claim you did something you did not do through a tool.',
].join(' ')

function fn(name: string, description: string, properties: Record<string, unknown>, required: string[] = []) {
  return {
    type: 'function' as const,
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required },
    },
  }
}

const S = { type: 'string' }
const N = { type: 'number' }

const TOOLS = [
  fn(
    'web_search',
    'Search the web for current information. Returns titles, links and snippets.',
    { query: S },
    ['query']
  ),
  fn('fetch_url', 'Read the text of a web page.', { url: S }, ['url']),
  fn('get_datetime', 'Current local date and time for the user.', {}),
  fn(
    'show_cards',
    'Show 1 to 6 visual result cards in the app (text, list, steps, chart, or stat = one big number in body with a caption in items).',
    {
      cards: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: S,
            title: S,
            body: S,
            items: { type: 'array', items: S },
            data: { type: 'array', items: { type: 'object', properties: { label: S, value: N } } },
            unit: S,
            image: S,
            links: { type: 'array', items: { type: 'object', properties: { title: S, url: S } } },
          },
        },
      },
    },
    ['cards']
  ),
  fn(
    'propose_phone_action',
    'Prepare an action on the user phone: alarm, timer, calendar_event, open_app or call. It does not run: the app asks the user to confirm. Use local time. alarm needs hour (0-23) and minute; timer needs seconds; calendar_event needs title and start (local ISO); open_app needs app (whatsapp, youtube, maps, chrome, gmail, calendar, clock, photos, messages, camera, settings); call needs number.',
    {
      kind: S,
      hour: N,
      minute: N,
      seconds: N,
      label: S,
      title: S,
      start: S,
      end: S,
      location: S,
      description: S,
      app: S,
      number: S,
    },
    ['kind']
  ),
  fn(
    'draft_message',
    'Prepare a draft email, SMS or WhatsApp message. This does NOT send anything; the app shows the draft and the user taps Send.',
    {
      kind: S,
      to: S,
      subject: S,
      body: S,
      attachments: { type: 'array', description: 'File names created in this turn (email only)', items: S },
    },
    ['kind', 'to', 'body']
  ),
  fn(
    'jellykit',
    'Hand a file job to the Jellykit toolbox when it is not one of the files you can create yourself: merge or split a PDF, compress or convert an image, CSV to JSON, format JSON, make a QR code, convert units, trim audio. It runs in the phone browser and shows the user a one-tap link. Pass the Jellykit tool slug (merge-pdf, image-compressor, json-formatter) or a category (images, pdf, data, developer, text, design, files, business, social, security, media, career) when you are unsure.',
    { tool: S },
    ['tool']
  ),
  fn('create_text_file', 'Create a .txt, .md, .csv, .json or .html file.', { filename: S, content: S }, ['filename', 'content']),
  fn(
    'create_pdf',
    'Create a PDF document.',
    {
      title: S,
      sections: {
        type: 'array',
        description: 'Sections of the document',
        items: { type: 'object', properties: { heading: S, text: S, bullets: { type: 'array', items: S } } },
      },
      filename: S,
    },
    ['title', 'sections']
  ),
  fn(
    'create_docx',
    'Create a Word document.',
    {
      title: S,
      sections: {
        type: 'array',
        description: 'Sections of the document',
        items: { type: 'object', properties: { heading: S, text: S, bullets: { type: 'array', items: S } } },
      },
      filename: S,
    },
    ['title', 'sections']
  ),
  fn(
    'create_xlsx',
    'Create an Excel spreadsheet. The first row of each sheet is the header.',
    {
      filename: S,
      sheets: {
        type: 'array',
        items: { type: 'object', properties: { name: S, rows: { type: 'array', items: { type: 'array', items: {} } } } },
      },
    },
    ['sheets']
  ),
  fn(
    'create_pptx',
    'Create a PowerPoint presentation.',
    {
      title: S,
      filename: S,
      slides: { type: 'array', items: { type: 'object', properties: { title: S, bullets: { type: 'array', items: S }, notes: S } } },
    },
    ['title', 'slides']
  ),
  fn(
    'create_chart',
    'Create a bar, line or pie chart image from numbers.',
    { kind: S, title: S, labels: { type: 'array', items: S }, values: { type: 'array', items: N }, unit: S, filename: S },
    ['kind', 'title', 'labels', 'values']
  ),
  fn(
    'create_audio',
    'Turn text into a spoken MP3 file using the NOVA voice.',
    { text: S, filename: S },
    ['text']
  ),
]

const JELLYKIT_CATEGORIES = new Set([
  'images',
  'pdf',
  'data',
  'developer',
  'text',
  'design',
  'files',
  'business',
  'social',
  'security',
  'media',
  'career',
])

/** The Jellykit page for a job: a category, a tool slug, or the toolbox itself. */
export function jellykitUrl(tool = '', url = ''): string {
  const direct = String(url ?? '').trim()
  if (/^https:\/\/([a-z0-9-]+\.)*jellykit\.site(\/|$)/i.test(direct)) return direct

  const slug = String(tool ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)

  if (!slug) return 'https://jellykit.site/'
  if (JELLYKIT_CATEGORIES.has(slug)) return `https://jellykit.site/${slug}/`
  return `https://jellykit.site/tools/${slug}/`
}

/** The intent URL a draft opens when the user taps Send; nothing is sent by NOVA itself. */
export function draftHandoff(draftId: string, approvalToken: string): { url: string; note: string } | null {
  const draft = drafts.get(draftId)
  if (!draft || draft.approvalToken !== approvalToken) return null

  const to = draft.to.trim()
  const body = draft.body
  const subject = draft.subject || 'Message from NOVA'

  if (draft.kind === 'email') {
    const url = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    return { url, note: 'The draft is filled in your mail app.' }
  }

  if (draft.kind === 'sms') {
    return {
      url: `sms:${encodeURIComponent(to)}?body=${encodeURIComponent(body)}`,
      note: 'The draft is filled in your messaging app.',
    }
  }

  const number = to.replace(/[^0-9]/g, '')
  return {
    url: `https://wa.me/${number}?text=${encodeURIComponent(body)}`,
    note: 'The draft is filled in WhatsApp.',
  }
}

function cleanTasks(now = Date.now()) {
  for (const [id, task] of tasks) {
    if (now - task.createdAt > TASK_TTL_MS) {
      tasks.delete(id)
      controllers.delete(id)
    }
  }

  while (tasks.size > MAX_TASKS) {
    const oldest = [...tasks.values()].sort((a, b) => a.createdAt - b.createdAt)[0]
    if (!oldest) break
    tasks.delete(oldest.id)
    controllers.delete(oldest.id)
  }
}

export function getChatTask(id: string): ChatTask | null {
  cleanTasks()
  return tasks.get(id) ?? null
}

export function cancelChatTask(id: string): boolean {
  const task = tasks.get(id)
  if (!task || task.status !== 'running') return false

  controllers.get(id)?.abort()
  task.status = 'cancelled'
  task.partial = ''
  task.progress.push({ message: 'Stopped.' })
  return true
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        const candidate = part as { type?: string; text?: string }
        return candidate?.type === 'text' && typeof candidate.text === 'string' ? candidate.text : ''
      })
      .join(' ')
  }
  return ''
}

function buildMessages(messages: unknown[], memories: string[]) {
  const safe = messages
    .filter((message): message is { role: string; content: unknown } => {
      const candidate = message as { role?: unknown }
      return Boolean(candidate) && (candidate.role === 'user' || candidate.role === 'assistant')
    })
    .slice(-24)
    .map((message) => ({ role: message.role, content: textOf(message.content).slice(0, 4000) }))
    .filter((message) => message.content.trim())

  const memoryBlock = memories.length
    ? `What you remember about this user: ${memories.slice(0, 12).join('; ')}.`
    : ''

  return [
    { role: 'system', content: memoryBlock ? `${SYSTEM_PROMPT} ${memoryBlock}` : SYSTEM_PROMPT },
    ...safe,
  ] as { role: string; content: string; tool_calls?: unknown; tool_call_id?: string }[]
}

function localNow() {
  const now = new Date()
  return `${now.toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' })} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`
}

type ToolContext = {
  fetchImpl: typeof fetch
  tavilyKey: string
  task: ChatTask
  cards: LocalCard[]
  actions: LocalPhoneAction[]
  sources: { title: string; url: string }[]
  files: LocalFile[]
  pendingDrafts: LocalDraft[]
  fishKey: string
  voice: string
}

function phoneSummary(kind: string, args: Record<string, unknown>): string {
  if (kind === 'alarm') return `Set an alarm for ${String(args.hour).padStart(2, '0')}:${String(args.minute).padStart(2, '0')}`
  if (kind === 'timer') return `Start a timer for ${args.seconds} seconds`
  if (kind === 'calendar_event') return `Add "${args.title}" to the calendar at ${args.start}`
  if (kind === 'open_app') return `Open ${args.app}`
  if (kind === 'call') return `Open the dialer with ${args.number}`
  return `Phone action: ${kind}`
}

async function runLocalTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  if (name === 'get_datetime') return localNow()

  if (name === 'web_search') {
    const query = typeof args.query === 'string' ? args.query.trim() : ''
    if (!query) return 'Search needs a query.'
    if (!ctx.tavilyKey) return 'Web search is not set up: add a Tavily key in Settings.'

    ctx.task.progress.push({ message: `Searching the web for "${query}"...` })

    const response = await ctx.fetchImpl(TAVILY_SEARCH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: ctx.tavilyKey,
        query,
        max_results: 6,
        include_answer: true,
        search_depth: 'basic',
      }),
    })

    if (!response.ok) return `Search failed (HTTP ${response.status}).`

    const data = (await response.json()) as {
      answer?: string
      results?: { title?: string; url?: string; content?: string }[]
    }

    const results = (data.results || []).slice(0, 6).filter((r) => r.url)
    for (const result of results) {
      if (result.url && !ctx.sources.some((s) => s.url === result.url)) {
        ctx.sources.push({ title: result.title || result.url, url: result.url })
      }
    }

    if (!results.length && !data.answer) return 'No results.'

    const body = results
      .map((r, i) => `${i + 1}. ${r.title || 'Untitled'} — ${r.url}\n${(r.content || '').slice(0, 500)}`)
      .join('\n\n')

    return [data.answer ? `Summary: ${data.answer}` : '', body].filter(Boolean).join('\n\n').slice(0, 6000)
  }

  if (name === 'fetch_url') {
    const url = typeof args.url === 'string' ? args.url.trim() : ''
    if (!/^https?:\/\//i.test(url)) return 'That is not a web address.'
    if (!ctx.tavilyKey) return 'Reading pages is not set up: add a Tavily key in Settings.'

    ctx.task.progress.push({ message: `Reading ${new URL(url).hostname}...` })

    const response = await ctx.fetchImpl(TAVILY_EXTRACT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: ctx.tavilyKey, urls: [url] }),
    })

    if (!response.ok) return `Could not read the page (HTTP ${response.status}).`

    const data = (await response.json()) as { results?: { url?: string; raw_content?: string }[] }
    const page = data.results?.[0]
    if (!page?.raw_content) return 'The page had no readable text.'

    return page.raw_content.slice(0, 8000)
  }

  if (name === 'show_cards') {
    const cards = Array.isArray(args.cards) ? (args.cards as LocalCard[]) : []
    const allowed = ['text', 'list', 'steps', 'chart', 'stat']

    for (const card of cards.slice(0, 6)) {
      if (!card || typeof card !== 'object') continue
      if (!allowed.includes(card.type)) card.type = 'text'
      if (typeof card.title !== 'string') card.title = ''
      if (typeof card.body !== 'string') card.body = ''
      if (typeof card.image === 'string' && !/^https:\/\//i.test(card.image)) delete card.image
      ctx.cards.push(card)
    }

    return `Showing ${ctx.cards.length} card(s).`
  }

  if (name === 'jellykit') {
    const tool = String(args.tool ?? '').trim()
    const url = jellykitUrl(tool, String(args.url ?? ''))
    const label = tool || 'the toolbox'

    ctx.cards.push({
      type: 'text',
      title: 'Jellykit',
      body: `Jellykit handles this in the browser, on this phone. Open ${label}, then pick the file there.`,
      links: [{ title: `Open Jellykit — ${label}`, url }],
    })

    return `Shown a Jellykit link: ${url}. The user taps it to open the browser; nothing was uploaded or converted. Keep the reply to one or two lines.`
  }

  if (name === 'create_text_file') {
    const file = await textFile(args.filename, String(args.content ?? ''))
    ctx.files.push(file)
    return `Created ${file.name}.`
  }

  if (name === 'create_pdf') {
    const file = await pdfFile(String(args.title || 'Document'), args.sections, args.filename)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }

  if (name === 'create_docx') {
    const file = await docxFile(String(args.title || 'Document'), args.sections, args.filename)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }

  if (name === 'create_xlsx') {
    const file = await xlsxFile(args.sheets, args.filename)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }

  if (name === 'create_pptx') {
    const file = await pptxFile(String(args.title || 'Presentation'), args.slides, args.filename)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }

  if (name === 'create_chart') {
    const labels = Array.isArray(args.labels) ? args.labels.map((l) => String(l)) : []
    const values = Array.isArray(args.values) ? args.values.map((v) => Number(v) || 0) : []
    if (!labels.length || labels.length !== values.length) {
      return 'A chart needs the same number of labels and values.'
    }
    const kind = ['bar', 'line', 'pie'].includes(String(args.kind)) ? (String(args.kind) as 'bar' | 'line' | 'pie') : 'bar'
    const file = await chartFile(kind, String(args.title || 'Chart'), labels, values, String(args.unit || ''), args.filename)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }

  if (name === 'create_audio') {
    const text = String(args.text ?? '').trim()
    if (!text) return 'There is nothing to speak.'
    ctx.task.progress.push({ message: 'Recording the NOVA voice...' })
    const file = await audioFile(text, ctx.fishKey, ctx.voice, ctx.fetchImpl, args.filename)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }

  if (name === 'draft_message') {
    const kind = ['email', 'sms', 'whatsapp'].includes(String(args.kind)) ? String(args.kind) : 'email'
    const to = String(args.to ?? '').trim()
    const body = String(args.body ?? '').trim()
    if (!to || !body) return 'A draft needs a recipient and a message.'

    const id = `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const draft: LocalDraft = {
      id,
      kind: kind as LocalDraft['kind'],
      to,
      subject: String(args.subject ?? ''),
      body,
      ...(Array.isArray(args.attachments)
        ? { attachments: (args.attachments as unknown[]).filter((a): a is string => typeof a === 'string') }
        : {}),
      approvalToken: `local-${id}`,
    }

    drafts.set(id, draft)
    ctx.pendingDrafts.push(draft)
    return `Drafted a ${kind} for ${to}. Nothing is sent until the user taps Send.`
  }

  if (name === 'propose_phone_action') {
    const kind = String(args.kind || '')
    if (!['alarm', 'timer', 'calendar_event', 'open_app', 'call'].includes(kind)) {
      return 'Unsupported phone action.'
    }

    const id = `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const action: LocalPhoneAction = {
      id,
      kind: kind as LocalPhoneAction['kind'],
      summary: phoneSummary(kind, args),
      params: args,
      approvalToken: `local-${id}`,
    }

    ctx.actions.push(action)
    ctx.task.progress.push({ message: 'Waiting for the user to confirm the phone action.' })

    return `Prepared: ${action.summary}. The app will ask the user before it runs.`
  }

  return `Unknown tool: ${name}`
}

type ToolCall = { id: string; name: string; arguments: string }

async function callGroq({
  messages,
  apiKey,
  fetchImpl,
  signal,
  onDelta,
}: {
  messages: unknown[]
  apiKey: string
  fetchImpl: typeof fetch
  signal: AbortSignal
  onDelta: (text: string) => void
}): Promise<{ reply: string; model: string; toolCalls: ToolCall[] }> {
  let model = DEFAULT_MODEL
  const send = (chosen: string) =>
    fetchImpl(GROQ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: chosen, messages, tools: TOOLS, stream: true, temperature: 0.6 }),
      signal,
    })

  let response = await send(model)

  if (!response.ok && response.status !== 401 && response.status !== 403) {
    model = model === DEFAULT_MODEL ? FALLBACK_MODEL : DEFAULT_MODEL
    response = await send(model)
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Groq HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
  }

  const reader = response.body?.getReader()
  if (!reader) throw new Error('Groq returned no stream')

  const decoder = new TextDecoder()
  let buffer = ''
  let reply = ''
  const calls: ToolCall[] = []

  const consume = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) return
    const payload = trimmed.slice(5).trim()
    if (!payload || payload === '[DONE]') return

    try {
      const event = JSON.parse(payload) as {
        model?: string
        choices?: {
          delta?: {
            content?: string
            tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
          }
        }[]
      }
      if (event.model) model = event.model

      const delta = event.choices?.[0]?.delta
      if (typeof delta?.content === 'string' && delta.content) {
        reply += delta.content
        onDelta(reply)
      }

      for (const call of delta?.tool_calls || []) {
        const index = typeof call.index === 'number' ? call.index : calls.length
        const slot = (calls[index] ??= { id: '', name: '', arguments: '' })
        if (call.id) slot.id = call.id
        if (call.function?.name) slot.name = call.function.name
        if (call.function?.arguments) slot.arguments += call.function.arguments
      }
    } catch {
      // A keep-alive or a partial line: the rest arrives with the next chunk.
    }
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) consume(line)
  }

  if (buffer) consume(buffer)

  return { reply: reply.trim(), model, toolCalls: calls.filter((call) => call.name) }
}

export type StartChatTaskOptions = {
  messages: unknown[]
  memories?: string[]
  apiKey: string
  tavilyKey?: string
  fishKey?: string
  voice?: string
  fetchImpl: typeof fetch
}

/** Starts the same kind of task the server used to run and returns its id at once. */
export function startChatTask({ messages, memories = [], apiKey, tavilyKey = '', fishKey = '', voice = '', fetchImpl }: StartChatTaskOptions): string {
  cleanTasks()

  const id = `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const task: ChatTask = {
    id,
    status: 'running',
    partial: '',
    progress: [{ message: 'NOVA is thinking...' }],
    createdAt: Date.now(),
  }

  tasks.set(id, task)

  const controller = new AbortController()
  controllers.set(id, controller)

  void (async () => {
    try {
      const conversation: { role: string; content: string; tool_calls?: unknown; tool_call_id?: string }[] =
        buildMessages(messages, memories)

      if (!conversation.some((message) => message.role === 'user')) {
        throw new Error('A user message is required.')
      }

      const ctx: ToolContext = {
    fetchImpl,
    tavilyKey,
    task,
    cards: [],
    actions: [],
    sources: [],
    files: [],
    pendingDrafts: [],
    fishKey,
    voice,
  }

      let reply = ''
      let model = DEFAULT_MODEL

      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        task.partial = ''
        reply = ''

        const answer = await callGroq({
          messages: conversation,
          apiKey,
          fetchImpl,
          signal: controller.signal,
          onDelta: (text) => {
            task.partial = text
          },
        })

        reply = answer.reply
        model = answer.model

        if (!answer.toolCalls.length || round === MAX_TOOL_ROUNDS) break

        conversation.push({
          role: 'assistant',
          content: reply,
          tool_calls: answer.toolCalls.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments || '{}' },
          })),
        })

        for (const call of answer.toolCalls) {
          let args: Record<string, unknown> = {}
          try {
            const parsed = JSON.parse(call.arguments || '{}') as unknown
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>
          } catch {
            args = {}
          }

          let output = ''
          try {
            output = await runLocalTool(call.name, args, ctx)
          } catch (error) {
            output = `Tool failed: ${error instanceof Error ? error.message : 'unknown error'}`
          }

          conversation.push({ role: 'tool', tool_call_id: call.id, content: output.slice(0, 8000) })
        }
      }

      if (task.status === 'cancelled') return

      if (!reply) throw new Error('NOVA returned an empty reply.')

      task.status = 'completed'
      task.partial = ''
      task.progress.push({ message: 'Done.' })
      task.result = {
        reply,
        model,
        ...(ctx.cards.length ? { cards: ctx.cards } : {}),
        ...(ctx.actions.length ? { actions: ctx.actions } : {}),
        ...(ctx.sources.length ? { sources: ctx.sources } : {}),
        ...(ctx.files.length ? { files: ctx.files } : {}),
        ...(ctx.pendingDrafts.length ? { drafts: ctx.pendingDrafts } : {}),
      }
    } catch (error) {
      if (task.status === 'cancelled' || (error instanceof Error && error.name === 'AbortError')) {
        task.status = 'cancelled'
        task.partial = ''
        return
      }

      task.status = 'failed'
      task.partial = ''
      task.error = error instanceof Error ? error.message : 'Chat request failed'
      task.progress.push({ message: 'Failed.' })
    } finally {
      controllers.delete(id)
    }
  })()

  return id
}

/** The JSON body the client's poller expects. */
export function chatTaskPayload(task: ChatTask) {
  return {
    taskId: task.id,
    status: task.status,
    progress: task.progress,
    partial: task.status === 'running' && task.partial.trim() ? task.partial : undefined,
    result: task.status === 'completed' ? task.result : undefined,
    error: task.status === 'failed' ? task.error : undefined,
  }
}
