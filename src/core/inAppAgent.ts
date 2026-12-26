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
  binaryFile,
  imagePdfFile,
  chartFile,
  docxFile,
  pdfFile,
  pptxFile,
  textFile,
  xlsxFile,
  type LocalFile,
} from './inAppFiles.ts'
import { recordLocalDraftHistory } from './localDraftHistory.ts'
import { recognizeImageDataUrl } from '../services/ocrService.ts'
import { listNOVACapabilities, getNOVACapabilitySummary } from './capabilityRegistry.ts'
import { assessLocalTaskCompletion, isLocalToolFailure } from './taskOutcome.ts'
import { clearTaskCheckpoint, readTaskStepReceipts, recordTaskStepReceipt, restoreTaskCheckpoint, retryProgressMessage, saveTaskCheckpoint, shouldRetryLocalTool } from './taskRecovery.ts'

declare global {
  interface Uint8Array {
    toHex(): string
  }
}

if (typeof Uint8Array.prototype.toHex !== 'function') {
  Uint8Array.prototype.toHex = function toHex() {
    return Array.from(this, (byte) => byte.toString(16).padStart(2, '0')).join('')
  }
}

export type ChatTaskStatus = 'running' | 'completed' | 'incomplete' | 'failed' | 'cancelled'

export type LocalDraft = {
  id: string
  kind: 'email' | 'sms' | 'whatsapp'
  to: string
  subject: string
  body: string
  attachments?: string[]
  approvalToken: string
  sendNow?: boolean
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
  runNow?: boolean
}

export type ChatTask = {
  id: string
  status: ChatTaskStatus
  partial: string
  progress: { message: string }[]
  plan?: { goal: string; steps: string[]; completed: number[] }
  result?: {
    reply: string
    model: string
    completion?: { status: 'completed' | 'incomplete'; reasons: string[] }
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
const MAX_TOOL_ROUNDS = 12
const DEFAULT_MODEL = 'openai/gpt-oss-120b'
const FALLBACK_MODEL = 'openai/gpt-oss-20b'
const VISION_MODEL = 'qwen/qwen3.8-27b'
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions'
const NVIDIA_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b'
const TAVILY_SEARCH = 'https://api.tavily.com/search'
const TAVILY_EXTRACT = 'https://api.tavily.com/extract'

const tasks = new Map<string, ChatTask>()
const controllers = new Map<string, AbortController>()

const SYSTEM_PROMPT = [
  'You are NOVA, the user\'s own AI assistant, like JARVIS: capable, direct and calm.',
  'You run inside the user\'s Android app, so you can act on their phone, search the web, work on their files and show result cards.',
  'Reply in the same language the user writes in (Malayalam for Malayalam). Be concrete and short; never repeat the greeting.',
  'Act instead of explaining how to act. When the user asks for something you can do with a tool, call the tool first and answer from its real result; give them the finished outcome, not the steps.',
  'Think through the goal, constraints, risks and likely next step before acting. You may independently plan, research, create local files, organize permitted information and complete requested on-device tasks. A clear, specific user command is authorization to perform that exact requested task; do not ask for a second NOVA confirmation. Do not infer authorization for a different recipient, content, amount or action. Never store health, financial, identity, contact, location or other sensitive information in ordinary memory. Android runtime permissions and external-app/platform controls remain mandatory.',
  'Use web_search for anything current or factual you are not sure about, and open pages with fetch_url when a snippet is not enough.',
  'Use show_cards when the answer is a list of results, steps or numbers; keep the spoken reply to the main point.',
  'When the user clearly says send/message/text/email to a named or uniquely resolved recipient, use draft_message with send_now=true so NOVA immediately executes the available send or handoff path without another NOVA confirmation. If the user only asks to compose/write/draft, use send_now=false. Resolve named people with find_contacts; if there are multiple matches, ask which person. Never claim a message was delivered unless the sending provider confirms it. WhatsApp public intents only open a prefilled chat; the user must still tap Send unless a supported official direct-send provider is configured.',
  'For app interaction, inspect_active_app first and use exact accessible labels. tap_active_control is restricted to non-sensitive navigation controls; never try to bypass its sensitive-action block. set_active_text only fills a non-password field and never submits. After every action inspect the screen again. Never claim that a message was sent or a form submitted.',
  'When the user asks to scroll or navigate a long screen, inspect_active_app first, then use scroll_active_app with forward or backward, and inspect again to verify the visible content changed. Do not claim success if the scroll result is false.',
  'For tasks inside another Android app, first check app_control_status. If access is enabled, use inspect_active_app to understand the visible screen before deciding the next step. If disabled, use enable_app_control and ask the user to enable NOVA in Android Accessibility settings. Screen inspection is read-only in this milestone: never claim to tap, type, send, purchase or complete an in-app action through accessibility yet. Use existing supported Android intents or app-specific tools where available, and report limitations honestly.',
  'When a user names a person for a call or message, use find_contacts first instead of asking for their phone number. If no contact matches or Contacts permission is denied, explain that clearly. If several contacts match, ask which person. A clear request to call authorizes opening the dialer immediately; Android or carrier confirmation controls still apply. A clear request to send a message authorizes immediate execution of the available send path without a second NOVA prompt. Use propose_phone_action for an alarm, timer, calendar event, app open or call the user clearly asked for. Execute these requested actions immediately. Android OS permission dialogs and external app controls cannot be bypassed.',
      'When the user explicitly asks for a follow-up or agrees to one, use create_follow_up so it is saved on-device and backed by an Android notification. Do not invent commitments, silently schedule check-ins, or create recurring notifications without consent. Use list_follow_ups and complete_follow_up to manage them.' ,
  'Use process_attachment for files already attached to this chat. The attachment data is passed to the tool; do not ask the user to attach the same file again. Supported jobs include image-to-PDF, image compression/conversion/resizing/cropping/rotation, PDF merge/split/read, text/CSV/TSV/JSON conversion and formatting, DOCX/XLSX/PPTX text extraction, and text find/replace. If an attachment is present, select it by its supplied name or use the first attachment. Be honest about formats and operations that are not supported.',
  'Use calculate for math, convert_units for unit conversion, generate_password, hash_text, uuid_generate, random_number, text_stats, get_weather, create_* tools to make new files, and file-read/file-edit kinds to work on attached text or PDF files.',
  'Plan multi-step tasks, execute tool calls in their declared order so dependent steps receive prior results, verify each result, and if a tool fails try a sensible alternative or explain the next step. Do not claim completion when a required step failed or the execution limit was reached. Never leave the user without a clear next action.',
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
  fn('generate_image', 'Generate one original 1024x1024 image from a text prompt using NVIDIA FLUX. This uses the configured NVIDIA API key and may incur provider charges; only call when the user explicitly requests image generation.', { prompt: S }, ['prompt']),
  fn('device_status', 'Inspect NOVA runtime and permitted device capabilities without collecting personal data.', {}),
  fn('nova_capability_catalog', 'List NOVA capabilities and their truthful implementation status. Filter by category, status (implemented, partial, planned), or query.', { category: S, status: S, query: S }),
  fn('get_task_status', 'Check the status and recent progress of a NOVA task by task id.', { task_id: S }, ['task_id']),
  fn('notification_status', 'Check NOVA reminder delivery status, pending Android notifications and blocked notifications.', {}),
  fn('open_installed_app', 'Open an installed Android app by its visible app name. Use for routine app launching.', { app: S }, ['app']),
  fn('app_control_status', 'Check whether NOVA has user-enabled Android Accessibility access for inspecting other apps.', {}),
  fn('find_contacts', 'Search the user\'s Android contacts by name after asking for Contacts permission. Return matching names and phone numbers; if several matches exist ask which person.', { query: S }, ['query']),
  fn('inspect_active_app', 'Read a bounded snapshot of visible controls in the currently active app. Use only when needed for the user\'s current task; password fields are never read.', {}),
  fn('scroll_active_app', 'Scroll the currently active app forward or backward when the user requests navigation or when needed to continue their task. Inspect the screen before and after scrolling.', { direction: S }, ['direction']),
  fn('tap_active_control', 'Tap one uniquely matching visible non-sensitive control by its exact accessible label. Never use for send, pay, purchase, delete, submit, call, post, share or account actions.', { label: S }, ['label']),
  fn('set_active_text', 'Enter text into one uniquely matching visible non-password editable field. This only fills the field and never submits or sends it.', { label: S, value: S }, ['label', 'value']),
  fn('enable_app_control', 'Open Android Accessibility settings so the user can explicitly enable NOVA app interaction. Never claim it is enabled until status confirms it.', {}),
  fn('open_webpage', 'Open an HTTP or HTTPS webpage in the phone browser. This is a visible browser handoff, not hidden website automation.', { url: S }, ['url']),
  fn('list_attached_files', 'List files already attached to this conversation with names, types and sizes. Do not ask the user to reattach them.', {}),
  fn('edit_office_document', 'Edit an attached DOCX, XLSX or PPTX by replacing exact text in supported editable text runs. The original is preserved; a new edited file is created.', { file: S, find: S, replace: S }, ['find', 'replace']),
  fn('edit_pdf', 'Add a text annotation to an attached PDF and create a new copy. Provide text, optional 1-based page, and optional x/y coordinates in PDF points.', { file: S, text: S, page: N, x: N, y: N }, ['text']),
  fn('rotate_pdf_pages', 'Rotate pages in an attached PDF by 90, 180 or 270 degrees. Provide optional comma-separated 1-based page numbers; omit pages to rotate all pages. Creates a new copy.', { file: S, degrees: N, pages: S }, ['degrees']),


  fn(
    'schedule_reminder',
    'Schedule an on-device reminder notification.',
    { title: S, when: S },
    ['title', 'when']
  ),
  fn('list_reminders', 'List scheduled reminders.', {}),
  fn('cancel_reminder', 'Cancel a scheduled reminder by its id or exact title.', { id: S, title: S }, []),
  fn('remember_preference', 'Save a stable, non-sensitive user preference or instruction to NOVA local memory. Only use when the user explicitly asks NOVA to remember it, or clearly confirms it should be remembered.', { content: S }, ['content']),
  fn('kb_add', 'Save a note or document to the on-device knowledge base.', { title: S, text: S }, ['title', 'text']),
  fn('kb_search', 'Search the on-device knowledge base and cite matches.', { query: S }, ['query']),
  fn('redact_text', 'Redact emails, phone numbers, cards and keys from text.', { text: S }, ['text']),
  fn('vault_save', 'Encrypt and store a secret locally.', { name: S, value: S, passphrase: S }, ['name', 'value', 'passphrase']),
  fn('vault_get', 'Decrypt a locally stored secret.', { name: S, passphrase: S }, ['name', 'passphrase']),
  fn('audit_log', 'Show recent NOVA actions for explainability.', {}, []),
  fn('install_plugin', 'Save a local prompt-and-tool-hint pack from JSON. This does not install executable code, add tools, or connect an external service.', { json: S }, ['json']),
  fn('list_plugins', 'List saved prompt-and-tool-hint packs. They do not create executable integrations.', {}, []),
  fn('run_code', 'Evaluate a safe arithmetic expression on the device.', { code: S }, ['code']),
  fn('shared_context', 'Read text shared into NOVA from another app.', {}, []),
  fn(
    'plan_task',
    'Create a numbered multi-step plan for a task. Use before executing complex work.',
    { goal: S, steps: { type: 'array', items: S } },
    ['goal', 'steps']
  ),
  fn(
    'complete_step',
    'Mark a step in the current plan as completed.',
    { step: N },
    ['step']
  ),
  fn('resume_plan', 'Show the current plan with completed steps marked.', {}),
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
    'Run an action on the user phone: alarm, timer, calendar_event, open_app or call. When the user clearly asks for an alarm, timer, calendar event or app open, NOVA executes it without another confirmation. Calls remain confirmation-gated. Android OS permissions and external-app Save/Send controls still apply. Use local time. alarm needs hour (0-23) and minute; timer needs seconds; calendar_event needs title and start (local ISO); open_app needs app (whatsapp, youtube, maps, chrome, gmail, calendar, clock, photos, messages, camera, settings, files); call needs number.',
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
      run_now: { type: 'boolean', description: 'true when the user asked for this action themselves' },
    },
    ['kind']
  ),
  fn(
    'draft_message',
    'Prepare or execute an explicitly requested email, SMS or WhatsApp message. Set send_now=true only when the user clearly asked to send; this immediately starts the available send/handoff path without another NOVA confirmation. Set false for compose/draft-only requests. Report whether it was actually sent or only handed off.',
    {
      kind: S,
      to: S,
      subject: S,
      body: S,
      attachments: { type: 'array', description: 'File names created in this turn (email only)', items: S },
      send_now: { type: 'boolean', description: 'true when the user asked you to send it; the app then sends without asking again' },
    },
    ['kind', 'to', 'body']
  ),
  fn(
    'process_attachment',
    'Process an attachment already supplied in this chat and return the output file. Kinds: image-to-pdf, image-compress, image-convert (format png/jpeg/webp), image-resize (width), image-crop (x/y/width/height), image-rotate (degrees), pdf-merge, pdf-split (pages e.g. "1,3-5"), qr-generate (text), json-format (format pretty/minify), csv-to-json, tsv-to-json, json-to-csv, json-to-tsv, text-uppercase, text-lowercase, text-titlecase, base64-encode/decode, url-encode/decode, file-read (optional start/end character offsets; start is inclusive and end is exclusive), file-edit (find/replace). Use file/name to choose an attachment; otherwise use the first one. Never ask for an already attached file again.',
    { kind: S, file: S, name: S, start: N, end: N, quality: N, format: S, width: N, x: N, y: N, height: N, degrees: N, pages: S, text: S, find: S, replace: S },
    ['kind']
  ),
  fn(
    'calculate',
    'Evaluate a math expression on the phone and return the result. Supports + - * / % ^, parentheses and functions like sqrt, sin, cos, tan, log, abs, round, floor, ceil, min, max, pow.',
    { expression: S },
    ['expression']
  ),
  fn(
    'convert_units',
    'Convert a number between units on the phone. Categories: length (m, cm, mm, km, in, ft, yd, mi), weight (mg, g, kg, lb, oz), temperature (c, f, k), volume (ml, l, gal, cup).',
    { value: N, from: S, to: S },
    ['value', 'from', 'to']
  ),
  fn('generate_password', 'Generate a secure random password on the phone.', { length: N, symbols: { type: 'boolean' } }, []),
  fn('hash_text', 'Hash text on the phone (sha1, sha256, sha384, sha512).', { text: S, algorithm: S }, ['text']),
  fn('uuid_generate', 'Generate a random UUID on the phone.', {}, []),
  fn('random_number', 'Generate a random number in a range on the phone.', { min: N, max: N, integer: { type: 'boolean' } }, []),
  fn('text_stats', 'Count words, characters, lines and sentences in text on the phone.', { text: S }, ['text']),
  fn('get_weather', 'Get current weather for a city using a free service (no key needed).', { city: S }, ['city']),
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

/** The intent URL a draft opens when the user taps Send; nothing is sent by NOVA itself. */
export function cancelDraft(draftId: string): boolean {
  const draft = drafts.get(draftId)
  if (!draft) return false
  drafts.delete(draftId)
  try {
    recordLocalDraftHistory({
      id: draft.id,
      kind: draft.kind,
      status: 'cancelled',
      at: Date.now(),
      attachmentCount: draft.attachments?.length || 0,
    })
  } catch {
    // History must never block a user-requested cancellation.
  }
  return true
}

export function draftHandoff(draftId: string, approvalToken: string): { url: string; note: string } | null {
  const draft = drafts.get(draftId)
  if (!draft || draft.approvalToken !== approvalToken) return null
  try {
    recordLocalDraftHistory({
      id: draft.id,
      kind: draft.kind,
      status: 'handoff_ready',
      at: Date.now(),
      attachmentCount: draft.attachments?.length || 0,
    })
  } catch {
    // History must never block the user-controlled handoff.
  }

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
      controllers.get(id)?.abort()
      if (task.status === 'running') {
        task.status = 'cancelled'
        task.partial = ''
      }
      tasks.delete(id)
      controllers.delete(id)
    }
  }

  while (tasks.size > MAX_TASKS) {
    const oldest = [...tasks.values()].sort((a, b) => a.createdAt - b.createdAt)[0]
    if (!oldest) break
    controllers.get(oldest.id)?.abort()
    if (oldest.status === 'running') {
      oldest.status = 'cancelled'
      oldest.partial = ''
    }
    tasks.delete(oldest.id)
    controllers.delete(oldest.id)
  }
}

export function getChatTask(id: string): ChatTask | null {
  cleanTasks()
  const active = tasks.get(id)
  if (active) return active
  const checkpoint = restoreTaskCheckpoint(id)
  if (!checkpoint) return null
  const receipts = readTaskStepReceipts(id)
  clearTaskCheckpoint(id)
  return {
    id: checkpoint.id,
    status: 'failed',
    partial: '',
    progress: [
      ...(receipts.length ? [{ message: `Before interruption, ${receipts.filter(item => item.outcome === 'completed').length} tool step(s) returned successfully. These are historical receipts, not proof of the overall task result.` }] : []),
      ...receipts.map(item => ({ message: item.outcome === 'started'
        ? `${item.tool.replace(/_/g, ' ')} was in progress when NOVA closed; its outcome is unknown. Check the real-world result before retrying.`
        : `Recorded ${item.outcome} step: ${item.tool.replace(/_/g, ' ')}.` })),
      { message: 'This task was interrupted when NOVA closed. It was not automatically restarted; please review and start it again.' },
    ],
    error: 'Task interrupted by app restart. No actions were automatically repeated.',
    createdAt: checkpoint.createdAt,
  }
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

export function shouldCreateExecutionPlan(request: string, attachmentCount = 0): boolean {
  const text = request.trim().toLowerCase()
  if (!text) return false
  const explicitPlan = /\b(plan|step[- ]by[- ]step|roadmap|workflow|end[- ]to[- ]end)\b/i.test(text)
  const actionVerbs = (text.match(/\b(research|search|compare|analyse|analyze|review|create|build|write|draft|edit|convert|organize|organise|test|verify|implement|prepare|summari[sz]e|find|check|audit|fix|debug|deploy)\b/gi) || []).length
  const sequencing = /\b(then|after that|next|first|finally|and also|along with)\b/i.test(text)
  const multipleDeliverables = /[,;]\s*(?:and\s+)?(?:create|build|write|prepare|compare|review|test|verify|edit|convert|summari[sz]e)\b/i.test(text)
  return explicitPlan || actionVerbs >= 3 || (actionVerbs >= 2 && sequencing) || multipleDeliverables || (attachmentCount > 1 && actionVerbs >= 1)
}

function createExecutionPlan(goal: string): { goal: string; steps: string[]; completed: number[] } {
  return {
    goal: goal.slice(0, 240),
    steps: ['Understand the request and constraints', 'Carry out the required work', 'Verify the results and report honestly'],
    completed: [],
  }
}

function completeExecutionPlanStep(task: ChatTask, step: number): void {
  if (!task.plan || step < 1 || step > task.plan.steps.length) return
  if (!task.plan.completed.includes(step)) task.plan.completed.push(step)
}

function buildMessages(messages: unknown[], memories: string[]) {
  const safe = messages
    .filter((message): message is { role: string; content: unknown } => {
      const candidate = message as { role?: unknown }
      return Boolean(candidate) && (candidate.role === 'user' || candidate.role === 'assistant')
    })
    .slice(-24)
    .map((message) => {
      if (Array.isArray(message.content)) {
        const parts = message.content.slice(0, 8).flatMap<{ type: string; text?: string; image_url?: { url: string; detail: string } }>((raw) => {
          if (!raw || typeof raw !== 'object') return []
          const part = raw as { type?: unknown; text?: unknown; image_url?: { url?: unknown } }
          if (part.type === 'text' && typeof part.text === 'string') {
            return [{ type: 'text', text: part.text.slice(0, 4000) }]
          }
          if (
            part.type === 'image_url' &&
            typeof part.image_url?.url === 'string' &&
            /^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(part.image_url.url) &&
            part.image_url.url.length <= 8 * 1024 * 1024
          ) {
            return [{ type: 'image_url', image_url: { url: part.image_url.url, detail: 'auto' } }]
          }
          return []
        })
        return { role: message.role, content: parts }
      }      return { role: message.role, content: textOf(message.content).slice(0, 4000) }
    })
    .filter((message) => Array.isArray(message.content) ? message.content.length > 0 : typeof message.content === 'string' && message.content.trim().length > 0)

  const memoryBlock = memories.length
    ? `What you remember about this user: ${memories.slice(0, 12).join('; ')}.`
    : ''

  return [
    { role: 'system', content: memoryBlock ? `${SYSTEM_PROMPT} ${memoryBlock}` : SYSTEM_PROMPT },
    ...safe,
  ] as { role: string; content: unknown; tool_calls?: unknown; tool_call_id?: string }[]
}

function localNow() {
  const now = new Date()
  return `${now.toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' })} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`
}

export type Attachment = {
  name: string
  mime: string
  size?: number
  text?: string
  dataUrl?: string
  truncated?: boolean
}

type ToolContext = {
  fetchImpl: typeof fetch
  signal: AbortSignal
  tavilyKey: string
  task: ChatTask
  cards: LocalCard[]
  actions: LocalPhoneAction[]
  sources: { title: string; url: string }[]
  files: LocalFile[]
  pendingDrafts: LocalDraft[]
  fishKey: string
  voice: string
  nvidiaApiKey: string
  imageGenerationEnabled: boolean
  attachment?: Attachment
  attachments?: Attachment[]
  userRequest: string
}

export function isExplicitPhoneActionRequest(request: string, kind: string): boolean {
  const text = request.trim().toLowerCase()
  if (!text || text.length > 2000 || text.includes('?')) return false
  if (/\b(?:how do i|how can i|can you explain|should i|would you|could you|what if|tell me how|show me how|draft|suggest|recommend|help me decide|maybe|perhaps|might|don't|do not|not yet)\b/.test(text)) return false
  const patterns: Record<string, RegExp> = {
    alarm: /\b(?:set|create|schedule|start)\b.{0,60}\balarm\b|\balarm\b.{0,40}\b(?:for|at)\b/,
    timer: /\b(?:set|start|create)\b.{0,60}\btimer\b|\btimer\s+for\b/,
    calendar_event: /\b(?:add|create|schedule|put)\b.{0,80}\b(?:event|appointment|meeting)\b/,
    open_app: /\b(?:open|launch|start)\b.{0,60}\b(?:app|settings|camera|files|whatsapp|instagram|youtube|maps|chrome|gmail|calendar|clock|photos|messages)\b/,
    call: /\b(?:call|phone|dial)\b.{0,80}/,
  }
  if (kind === 'call') return false
  return patterns[kind]?.test(text) ?? false
}

function phoneSummary(kind: string, args: Record<string, unknown>): string {
  if (kind === 'alarm') return `Set an alarm for ${String(args.hour).padStart(2, '0')}:${String(args.minute).padStart(2, '0')}`
  if (kind === 'timer') return `Start a timer for ${args.seconds} seconds`
  if (kind === 'calendar_event') return `Add "${args.title}" to the calendar at ${args.start}`
  if (kind === 'open_app') return `Open ${args.app}`
  if (kind === 'call') return `Open the dialer with ${args.number}`
  return `Phone action: ${kind}`
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('That image could not be read.'))
    image.src = src
  })
}

/** Parse CSV/TSV with quoted delimiters, escaped quotes and newlines under explicit limits. */
function parseDelimitedRows(input: string, delimiter: string, maxRows = 5001, maxColumns = 100): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let truncated = false

  const pushCell = () => {
    if (row.length < maxColumns) row.push(cell)
    else truncated = true
    cell = ''
  }
  const pushRow = () => {
    pushCell()
    if (row.some(value => value.length) || row.length > 1) {
      if (rows.length < maxRows) rows.push(row)
      else truncated = true
    }
    row = []
  }

  for (let i = 0; i < input.length; i += 1) {
    if (rows.length >= maxRows) {
      truncated = true
      break
    }
    const char = input[i]
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (char === '"') {
        quoted = false
      } else {
        cell += char
      }
    } else if (char === '"' && cell.length === 0) {
      quoted = true
    } else if (char === delimiter) {
      pushCell()
    } else if (char === '\n' || char === '\r') {
      pushRow()
      if (char === '\r' && input[i + 1] === '\n') i += 1
    } else {
      cell += char
    }
  }

  if (!truncated && (cell.length || row.length)) pushRow()
  if (quoted) truncated = true
  return { rows, truncated }
}

function delimitedCell(value: unknown): string {
  const cell = value === null || value === undefined ? '' : String(value)
  return /[",\r\n\t]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  if (typeof dataUrl !== 'string' || !/^data:[^;,]+;base64,[A-Za-z0-9+/=\s]+$/i.test(dataUrl)) {
    throw new Error('The attachment data is missing or is not a valid base64 file. Select the file again.')
  }
  const comma = dataUrl.indexOf(',')
  const base64 = dataUrl.slice(comma + 1).replace(/\s/g, '')
  if (!base64 || base64.length % 4 === 1) {
    throw new Error('The attachment data is incomplete or damaged. Select the file again.')
  }
  let binary: string
  try {
    binary = atob(base64)
  } catch {
    throw new Error('The attachment data could not be decoded. Select the file again.')
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function attachmentDataError(attachment: Attachment): string | null {
  if (attachment.size !== undefined && (!Number.isFinite(attachment.size) || attachment.size < 0 || attachment.size > 5 * 1024 * 1024)) {
    return 'This attachment exceeds NOVA\'s 5 MB per-file limit or has invalid size metadata.'
  }
  if (!attachment.dataUrl) return null
  if (!/^data:[^;,]+;base64,[A-Za-z0-9+/=\s]+$/i.test(attachment.dataUrl)) {
    return 'NOVA could not validate the attached file data. Select the file again.'
  }
  const encoded = attachment.dataUrl.slice(attachment.dataUrl.indexOf(',') + 1).replace(/\s/g, '')
  if (!encoded || encoded.length % 4 === 1) return 'The attached file appears incomplete or damaged. Select it again.'
  return null
}

function pdfAttachments(list: Attachment[]): Attachment[] {
  return list.filter((a) => /pdf/i.test(a.mime) || /\.pdf$/i.test(a.name))
}

function fileBase(name: string): string {
  return name.replace(/\.[a-z0-9]{1,5}$/i, '') || 'nova-file'
}

function imageGeometry(kind: string, image: { naturalWidth: number; naturalHeight: number }, args: Record<string, unknown>) {
  const iw = image.naturalWidth
  const ih = image.naturalHeight
  let width = iw
  let height = ih
  let sx = 0
  let sy = 0
  let sw = iw
  let sh = ih
  let rotation = 0

  if (kind === 'image-resize') {
    const scale = Math.min(1, Math.max(0.05, Number(args.width) > 0 ? Number(args.width) / iw : 1))
    width = Math.max(1, Math.round(iw * scale))
    height = Math.max(1, Math.round(ih * scale))
  } else if (kind === 'image-crop') {
    sx = Math.max(0, Math.min(iw - 1, Number(args.x) || 0))
    sy = Math.max(0, Math.min(ih - 1, Number(args.y) || 0))
    sw = Math.max(1, Math.min(iw - sx, Number(args.width) > 0 ? Number(args.width) : iw - sx))
    sh = Math.max(1, Math.min(ih - sy, Number(args.height) > 0 ? Number(args.height) : ih - sy))
    width = sw
    height = sh
  } else if (kind === 'image-rotate') {
    rotation = (Number(args.degrees) || 0) * (Math.PI / 180)
    const cos = Math.abs(Math.cos(rotation))
    const sin = Math.abs(Math.sin(rotation))
    width = Math.max(1, Math.round(iw * cos + ih * sin))
    height = Math.max(1, Math.round(iw * sin + ih * cos))
  }

  return { width, height, sx, sy, sw, sh, rotation }
}

function imageQuality(kind: string, args: Record<string, unknown>): number {
  if (kind === 'image-compress' && Number(args.quality) > 0 && Number(args.quality) <= 1) {
    return Number(args.quality)
  }
  if (kind === 'image-resize') return 0.92
  return 0.7
}

function unsupportedFileJobReply(kind: string): string | null {
  const k = kind.toLowerCase().replace(/[_\s]+/g, '-')
  if (k.includes('video')) {
    return 'NOVA cannot edit or trim video on the phone yet. Use your phone’s video or gallery editor for that.'
  }
  if (k.includes('audio')) {
    return 'NOVA cannot edit or trim audio on the phone yet. Use an audio editor app for that.'
  }
  if (k.includes('pdf') && !k.includes('image-to-pdf') && !k.includes('merge') && !k.includes('split')) {
    return 'NOVA can extract PDF text with file-read and merge or split PDF pages. Editing PDF page content is not supported on the phone yet.'
  }
  if (k.includes('unit') || (k.includes('convert') && !k.includes('image') && !k.includes('pdf') && !k.includes('csv') && !k.includes('json') && !k.includes('base64') && !k.includes('url'))) {
    return 'NOVA cannot convert units as a file job, but the convert_units tool can convert numbers directly.'
  }
  if (k.includes('social') || k.includes('instagram') || k.includes('facebook') || k.includes('twitter') || k.includes('linkedin') || k.includes('tiktok')) {
    return 'NOVA cannot resize images to social-media sizes on the phone yet. Use image-resize with a width in pixels instead.'
  }
  return null
}

function xmlEscapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function xmlDecodeText(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}


function extractRtfPlainText(rtf: string): string {
  const hiddenDestinations = /^(?:fonttbl|colortbl|stylesheet|info|pict|object|header\d*|footer\d*|filetbl|listtable|listoverridetable|generator|xmlnstbl|datastore|themedata|colorschememapping)$/i
  const stack: boolean[] = []
  let hidden = false
  let fallbackCharacters = 0
  let output = ''

  for (let i = 0; i < rtf.length;) {
    const char = rtf[i]
    if (char === '{') {
      const nextGroup = rtf.slice(i + 1).match(/^\\(?:\*\\)?([a-zA-Z]+)/)
      stack.push(hidden)
      if (nextGroup && hiddenDestinations.test(nextGroup[1])) hidden = true
      i += 1
      continue
    }
    if (char === '}') {
      hidden = stack.length ? stack.pop()! : false
      i += 1
      continue
    }
    if (char !== '\\') {
      if (!hidden && fallbackCharacters > 0) fallbackCharacters -= 1
      else if (!hidden) output += char
      i += 1
      continue
    }

    i += 1
    if (i >= rtf.length) break
    const symbol = rtf[i]
    if (symbol === "'" && /^[0-9a-f]{2}$/i.test(rtf.slice(i + 1, i + 3))) {
      const byte = Number.parseInt(rtf.slice(i + 1, i + 3), 16)
      if (!hidden && fallbackCharacters > 0) fallbackCharacters -= 1
      else if (!hidden) output += new TextDecoder('windows-1252').decode(new Uint8Array([byte]))
      i += 3
      continue
    }
    if (!/[a-zA-Z]/.test(symbol)) {
      if (!hidden && fallbackCharacters > 0) fallbackCharacters -= 1
      else if (!hidden && (symbol === '\\' || symbol === '{' || symbol === '}')) output += symbol
      else if (!hidden && symbol === '~') output += ' '
      else if (!hidden && symbol === '_') output += '-'
      i += 1
      continue
    }

    const match = rtf.slice(i).match(/^([a-zA-Z]+)(-?\d+)? ?/)
    if (!match) { i += 1; continue }
    const word = match[1].toLowerCase()
    const parameter = match[2] === undefined ? null : Number(match[2])
    i += match[0].length
    if (hidden) continue
    if (word === 'u' && parameter !== null) {
      const code = parameter < 0 ? parameter + 65536 : parameter
      output += String.fromCharCode(code)
      fallbackCharacters = 1
    } else if (word === 'par' || word === 'line') output += '\n'
    else if (word === 'tab') output += '\t'
  }

  return output.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

async function editOfficeAttachment(attachment: Attachment, base: string, find: string, replacement: string): Promise<{ file: LocalFile; count: number } | null> {
  if (!attachment.dataUrl) return null
  const bytes = dataUrlToBytes(attachment.dataUrl)

  if (attachment.mime.includes('wordprocessingml') || /\.docx$/i.test(attachment.name)) {
    // Edit Word text runs in-place inside the original package. Rebuilding from
    // extracted plain text destroys styles, tables, headers, images and layout.
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(bytes)
    let count = 0
    const wordParts = Object.keys(zip.files).filter(name =>
      /^word\/(document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml$/.test(name)
    )
    for (const partName of wordParts) {
      const entry = zip.files[partName]
      let xml = await entry.async('text')
      xml = xml.replace(/(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g, (_match, open, raw, close) => {
        const value = xmlDecodeText(raw)
        const occurrences = value.split(find).length - 1
        if (!occurrences) return open + raw + close
        count += occurrences
        return open + xmlEscapeText(value.split(find).join(replacement)) + close
      })
      zip.file(partName, xml)
    }
    if (!count) return { file: null as unknown as LocalFile, count: 0 }
    const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
    return { file: await binaryFile(`${base}-edited.docx`, blob), count }
  }

  if (attachment.mime.includes('spreadsheetml') || /\.xlsx$/i.test(attachment.name)) {
    // Patch worksheet/shared-string XML inside the original ZIP package. This
    // avoids round-tripping the workbook through a parser that may drop styles,
    // formulas, drawings, relationships, charts, or workbook metadata.
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(bytes)
    let count = 0
    const textParts = Object.keys(zip.files).filter(name =>
      name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(name)
    )
    for (const partName of textParts) {
      const entry = zip.files[partName]
      let xml = await entry.async('text')
      if (partName === 'xl/sharedStrings.xml') {
        // Shared strings are the common XLSX text storage; patch text nodes only.
        xml = xml.replace(/(<(?:\w+:)?t(?:\s[^>]*)?>)([\s\S]*?)(<\/(?:\w+:)?t>)/g, (_match: string, open: string, raw: string, close: string) => {
          const value = xmlDecodeText(raw)
          const occurrences = value.split(find).length - 1
          if (!occurrences) return open + raw + close
          count += occurrences
          return open + xmlEscapeText(value.split(find).join(replacement)) + close
        })
      } else {
        xml = xml.replace(/(<(?:\w+:)?c\b(?=[^>]*\bt="(?:str|inlineStr)")[^>]*>)([\s\S]*?)(<\/(?:\w+:)?c>)/g, (_match, open, body, close) => {
          // Never alter a formula cell's cached string result.
          if (/<(?:\w+:)?f\b/.test(body)) return open + body + close
          const updatedBody = body.replace(/(<(?:\w+:)?v(?:\s[^>]*)?>)([\s\S]*?)(<\/(?:\w+:)?v>)/g, (_valueMatch: string, valueOpen: string, raw: string, valueClose: string) => {
            const value = xmlDecodeText(raw)
            const occurrences = value.split(find).length - 1
            if (!occurrences) return valueOpen + raw + valueClose
            count += occurrences
            return valueOpen + xmlEscapeText(value.split(find).join(replacement)) + valueClose
          })
          const inlineBody = updatedBody.replace(/(<(?:\w+:)?t(?:\s[^>]*)?>)([\s\S]*?)(<\/(?:\w+:)?t>)/g, (_valueMatch: string, valueOpen: string, raw: string, valueClose: string) => {
            const value = xmlDecodeText(raw)
            const occurrences = value.split(find).length - 1
            if (!occurrences) return valueOpen + raw + valueClose
            count += occurrences
            return valueOpen + xmlEscapeText(value.split(find).join(replacement)) + valueClose
          })
          return open + inlineBody + close
        })
      }
      zip.file(partName, xml)
    }
    if (!count) return { file: null as unknown as LocalFile, count: 0 }
    const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    return { file: await binaryFile(`${base}-edited.xlsx`, blob), count }
  }

  if (attachment.mime.includes('presentationml') || /\.pptx$/i.test(attachment.name)) {
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(bytes)
    let count = 0
    const slides = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    for (const slideName of slides) {
      const entry = zip.files[slideName]
      let xml = await entry.async('text')
      xml = xml.replace(/(<a:t(?:\s[^>]*)?>)([\s\S]*?)(<\/a:t>)/g, (_match, open, raw, close) => {
        const value = xmlDecodeText(raw)
        const occurrences = value.split(find).length - 1
        if (occurrences) {
          count += occurrences
          return open + xmlEscapeText(value.split(find).join(replacement)) + close
        }
        return open + raw + close
      })
      zip.file(slideName, xml)
    }
    if (!count) return { file: null as unknown as LocalFile, count: 0 }
    const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
    return { file: await binaryFile(`${base}-edited.pptx`, blob), count }
  }

  return null
}

async function processAttachment(kind: string, args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')

  const unsupportedReply = unsupportedFileJobReply(kind)
  if (unsupportedReply) return unsupportedReply

  if (kind === 'qr-generate') {
    const text = String(args.text ?? args.content ?? args.url ?? '').trim()
    if (!text) return 'QR generation needs text or a link in "text".'
    ctx.task.progress.push({ message: 'Generating a QR code on this phone...' })
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const QRCode = (await import('qrcode')).default ?? (await import('qrcode'))
    const dataUrl = await (QRCode as any).toDataURL(text, { width: 512, margin: 2, errorCorrectionLevel: 'M' })
    const file = await binaryFile('qr-code.png', new Blob([dataUrlToBytes(dataUrl).slice()], { type: 'image/png' }))
    ctx.files.push(file)
    return `Created ${file.name} for "${text.slice(0, 60)}".`
  }

  const list = ctx.attachments && ctx.attachments.length ? ctx.attachments : (ctx.attachment ? [ctx.attachment] : [])
  if (!list.length) return 'The user has not attached a file in this chat. Ask them to attach it first.'
  const requested = typeof args.file === 'string' ? args.file : (typeof args.name === 'string' ? args.name : '')
  const attachment = requested
    ? list.find(a => a.name === requested)
    : list[0]
  if (requested && !attachment) {
    return `I could not find an attached file named ${requested}. Available files: ${list.map(a => a.name).join(', ')}.`
  }
  if (!attachment) return 'No attachment is available.'

  const validationError = attachmentDataError(attachment)
  if (validationError) return validationError

  const base = fileBase(attachment.name)

  if (kind === 'file-read' || kind === 'read-file' || kind === 'read') {
    if (attachment.text) {
      const outputLimit = 8000
      const source = attachment.text
      const hasStart = args.start !== undefined && args.start !== null
      const hasEnd = args.end !== undefined && args.end !== null
      if (hasStart && (!Number.isSafeInteger(args.start) || Number(args.start) < 0)) {
        return 'Invalid start offset. Use a non-negative whole number of characters.'
      }
      if (hasEnd && (!Number.isSafeInteger(args.end) || Number(args.end) < 0)) {
        return 'Invalid end offset. Use a non-negative whole number of characters.'
      }
      const requestedStart = hasStart ? Number(args.start) : 0
      const requestedEnd = hasEnd ? Number(args.end) : source.length
      if (requestedEnd < requestedStart) {
        return `Invalid character range: end (${requestedEnd}) must be greater than or equal to start (${requestedStart}).`
      }
      if (requestedStart > source.length) {
        return `Start offset ${requestedStart} is beyond the available text length of ${source.length} characters.`
      }
      const start = requestedStart
      const end = Math.min(requestedEnd, source.length)
      const selected = source.slice(start, end)
      const warnings = []
      if (start > 0) warnings.push(`This excerpt starts at character ${start}; earlier content was not included.`)
      if (end < source.length) warnings.push(`More content remains after character ${end}. Request another range using start=${end} and a later end.`)
      if (selected.length > outputLimit) warnings.push('This tool can return at most 8,000 characters at a time. Request a smaller range.')
      if (attachment.truncated) warnings.push('The attachment was also truncated to its first 40,000 characters before upload. Content beyond that was not provided to NOVA.')
      const warning = warnings.length ? '\n\n[WARNING: ' + warnings.join(' ') + ']' : ''
      const contentLimit = Math.max(0, outputLimit - warning.length)
      return selected.slice(0, contentLimit) + warning
    }
    if (attachment.dataUrl && (attachment.mime.toLowerCase().includes('pdf') || /\.pdf$/i.test(attachment.name))) {
      let doc: any = null
      try {
        if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const pdfjsLib = await import('pdfjs-dist')
        if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
          try {
            const workerModule = await import('pdfjs-dist/build/pdf.worker.mjs?url')
            pdfjsLib.GlobalWorkerOptions.workerSrc = (workerModule as { default: string }).default
          } catch {
            // Some WebViews can run the parser without an explicit worker URL.
          }
        }
        const bytes = dataUrlToBytes(attachment.dataUrl)
        doc = await pdfjsLib.getDocument({ data: bytes }).promise
        const parts: string[] = []
        const pagesNeedingOcr: number[] = []
        const outputLimit = 8000
        const pageLimit = 100
        let charCount = 0
        let truncated = doc.numPages > pageLimit
        let pagesRead = 0
        for (let i = 1; i <= Math.min(doc.numPages, pageLimit); i += 1) {
          if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
          const page = await doc.getPage(i)
          const content = await page.getTextContent()
          const items = content.items.filter((item: any) => typeof item.str === 'string' && item.str.trim())
          const lines = new Map<number, { x: number; text: string }[]>()
          for (const item of items) {
            const x = Number(item.transform?.[4] ?? 0)
            const y = Number(item.transform?.[5] ?? 0)
            const lineKey = Math.round(y / 2) * 2
            const line = lines.get(lineKey) ?? []
            line.push({ x, text: item.str })
            lines.set(lineKey, line)
          }
          const pageText = [...lines.entries()]
            .sort((a, b) => b[0] - a[0])
            .map(([, line]) => {
              line.sort((a, b) => a.x - b.x)
              let previousX: number | null = null
              return line.map((item) => {
                const separator = previousX !== null && item.x - previousX > 28 ? '\t' : ' '
                previousX = item.x
                return (separator + item.text).trimStart()
              }).join('').trim()
            })
            .filter(Boolean)
            .join('\n')
            .trim()
          pagesRead = i
          if (!pageText) pagesNeedingOcr.push(i)
          const pageOutput = pageText ? `[Page ${i}]\n${pageText}\n` : ''
          const remaining = outputLimit - charCount
          if (pageOutput.length > remaining) {
            if (remaining > 0) parts.push(pageOutput.slice(0, remaining))
            truncated = true
            break
          }
          if (pageOutput) {
            parts.push(pageOutput)
            charCount += pageOutput.length
          }
          if (charCount >= outputLimit) {
            truncated = i < doc.numPages
            break
          }
        }
        let extracted = parts.join('').trim()
        const ocrParts: string[] = []
        const ocrPages = pagesNeedingOcr.slice(0, 20)
        for (const pageNumber of ocrPages) {
          if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
          const page = await doc.getPage(pageNumber)
          const viewport = page.getViewport({ scale: 1.5 })
          const canvas = document.createElement('canvas')
          canvas.width = Math.ceil(viewport.width)
          canvas.height = Math.ceil(viewport.height)
          try {
            const context = canvas.getContext('2d')
            if (!context) throw new Error('Could not prepare a PDF page for OCR.')
            await page.render({ canvas, canvasContext: context, viewport }).promise
            if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
            const pageText = await recognizeImageDataUrl(canvas.toDataURL('image/jpeg', 0.82))
            if (pageText) ocrParts.push(`[Page ${pageNumber} - OCR]\n${pageText}`)
          } finally {
            canvas.width = 1
            canvas.height = 1
          }
        }
        const ocrText = ocrParts.join('\n\n')
        const remaining = Math.max(0, outputLimit - extracted.length)
        if (ocrText && remaining > 0) {
          const separator = extracted ? '\n\n' : ''
          const room = Math.max(0, remaining - separator.length)
          extracted = [extracted, ocrText.slice(0, room)].filter(Boolean).join(separator)
          if (ocrText.length > room) truncated = true
        } else if (ocrText) {
          truncated = true
        }
        if (!extracted) {
          return pagesNeedingOcr.length
            ? 'This PDF has no selectable text and on-device OCR did not detect readable text in the scanned pages.'
            : 'This PDF has no readable text in the pages processed.'
        }
        const notes = [
          truncated ? `PDF extraction was limited to ${outputLimit} characters or ${pageLimit} pages; ${pagesRead} page(s) were inspected.` : '',
          pagesNeedingOcr.length ? `On-device OCR was attempted on ${ocrPages.length} scanned page(s); ${ocrParts.length} page(s) produced text.` : '',
          pagesNeedingOcr.length > ocrPages.length ? 'OCR was limited to the first 20 scanned pages.' : '',
          'Tab spacing is an approximate layout hint; complex PDF tables may not preserve exact cell boundaries.',
        ].filter(Boolean)
        return extracted + (notes.length ? '\n\n[' + notes.join(' ') + ']' : '')
      } catch (error) {
        if (ctx.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
        return `Could not read the PDF: ${error instanceof Error ? error.message : 'unknown error'}`
      } finally {
        try { await doc?.destroy?.() } catch { /* cleanup must not hide extraction results */ }
      }
    }
    if (attachment.dataUrl && attachment.mime.startsWith('image/')) {
      try {
        const extracted = await recognizeImageDataUrl(attachment.dataUrl)
        return extracted || 'On-device OCR did not detect readable text in this image.'
      } catch (error) {
        return `Could not run on-device image OCR: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    }

    if (attachment.dataUrl && (attachment.mime.includes('wordprocessingml') || /\.docx$/i.test(attachment.name))) {
      try {
        if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const mammoth = await import('mammoth')
        const bytes = dataUrlToBytes(attachment.dataUrl)
        const options = typeof Buffer !== 'undefined' ? { buffer: Buffer.from(bytes) } : { arrayBuffer: bytes.buffer as ArrayBuffer }
        const result = await mammoth.extractRawText(options as any)
        if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const fullText = (result.value || '').replace(/\r\n?/g, '\n').trim()
        if (!fullText) {
          const warningCount = Array.isArray(result.messages) ? result.messages.length : 0
          return warningCount
            ? `The DOCX contains no readable text. The document parser reported ${warningCount} warning(s); it may contain unsupported or image-only content.`
            : 'The document has no readable text. It may be empty or contain only images.'
        }
        const truncated = fullText.length > 8000
        const extracted = fullText.slice(0, 8000)
        const warningCount = Array.isArray(result.messages) ? result.messages.length : 0
        const notes = [
          truncated ? '[DOCX text preview limited to 8,000 characters. The original document is unchanged.]' : '',
          warningCount ? `[Document parser reported ${warningCount} warning(s); some content or formatting may not have been extracted.]` : '',
        ].filter(Boolean)
        return [extracted, ...notes].join('\n\n')
      } catch (error) {
        if (ctx.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
        return `Could not read the document: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    }

    if (attachment.dataUrl && (attachment.mime.includes('spreadsheetml') || /\.xlsx$/i.test(attachment.name))) {
      try {
        const XLSX = await import('xlsx')
        const bytes = dataUrlToBytes(attachment.dataUrl)
        const workbook = XLSX.read(bytes, { type: 'array' })
        const parts: string[] = []
        const sheetNames = workbook.SheetNames.slice(0, 20)
        let charCount = 0
        let truncated = workbook.SheetNames.length > sheetNames.length
        for (const sheetName of sheetNames) {
          if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
          const sheet = workbook.Sheets[sheetName]
          if (!sheet || !sheet['!ref']) continue
          const usedRange = XLSX.utils.decode_range(sheet['!ref'])
          const boundedRange = {
            s: { r: usedRange.s.r, c: usedRange.s.c },
            e: {
              r: Math.min(usedRange.e.r, usedRange.s.r + 199),
              c: Math.min(usedRange.e.c, usedRange.s.c + 49),
            },
          }
          if (usedRange.e.r > boundedRange.e.r || usedRange.e.c > boundedRange.e.c) truncated = true
          const boundedSheet = { ...sheet, '!ref': XLSX.utils.encode_range(boundedRange) }
          const csv = XLSX.utils.sheet_to_csv(boundedSheet)
          const heading = `# ${sheetName}\n`
          const remaining = 8000 - charCount
          if (remaining <= 0) { truncated = true; break }
          const selected = (heading + csv).slice(0, remaining)
          parts.push(selected)
          charCount += selected.length
          if (selected.length < heading.length + csv.length || charCount >= 8000) {
            truncated = true
            break
          }
        }
        const extracted = parts.join('\n\n').trim()
        if (!extracted) return 'The spreadsheet has no readable content.'
        return extracted + (truncated ? '\n\n[Spreadsheet preview limited to 20 sheets, 200 rows and 50 columns per sheet, and 8,000 characters.]' : '')
      } catch (error) {
        return `Could not read the spreadsheet: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    }

    if (attachment.dataUrl && (attachment.mime.includes('presentationml') || /\.pptx$/i.test(attachment.name))) {
      try {
        const JSZip = (await import('jszip')).default
        const bytes = dataUrlToBytes(attachment.dataUrl)
        const zip = await JSZip.loadAsync(bytes)
        const slideFiles = Object.keys(zip.files)
          .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name) && !zip.files[name].dir)
          .sort((a, b) => {
            const aNumber = Number(a.match(/slide(\d+)\.xml$/)?.[1] || 0)
            const bNumber = Number(b.match(/slide(\d+)\.xml$/)?.[1] || 0)
            return aNumber - bNumber
          })
        const texts: string[] = []
        let charCount = 0
        let truncated = slideFiles.length > 100
        for (const slideFile of slideFiles.slice(0, 100)) {
          if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
          const xml = await zip.files[slideFile].async('text')
          const matches = [...xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)]
          const slideText = matches.map((match) => xmlDecodeText(match[1])).join(' ').trim()
          if (!slideText) continue
          const remaining = 8000 - charCount
          if (remaining <= 0) { truncated = true; break }
          const selected = slideText.slice(0, remaining)
          texts.push(selected)
          charCount += selected.length
          if (selected.length < slideText.length || charCount >= 8000) {
            truncated = true
            break
          }
        }
        const extracted = texts.join('\n\n').trim()
        if (!extracted) return 'The presentation has no readable text.'
        return extracted + (truncated ? '\n\n[Presentation extraction was limited to 8,000 characters or 100 slides.]' : '')
      } catch (error) {
        return `Could not read the presentation: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    }

    if (attachment.dataUrl && (attachment.mime.toLowerCase().includes('rtf') || /\.rtf$/i.test(attachment.name))) {
      try {
        if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const bytes = dataUrlToBytes(attachment.dataUrl)
        const decoded = new TextDecoder('windows-1252').decode(bytes)
        if (!/^\s*\{\\rtf\d*/i.test(decoded)) return 'This file has an RTF extension but does not contain a valid RTF document header.'
        const extracted = extractRtfPlainText(decoded)
        if (!extracted) return 'The RTF document has no readable text.'
        const truncated = extracted.length > 8000
        return extracted.slice(0, 8000) + (truncated ? '\n\n[RTF text preview limited to 8,000 characters. The original file is unchanged.]' : '')
      } catch (error) {
        if (ctx.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
        return `Could not read the RTF document: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    }

    if (attachment.dataUrl && (attachment.mime.includes('opendocument') || /\.(odt|ods|odp)$/i.test(attachment.name))) {
      try {
        const JSZip = (await import('jszip')).default
        const zip = await JSZip.loadAsync(dataUrlToBytes(attachment.dataUrl))
        const contentFile = zip.file('content.xml')
        if (!contentFile) return 'This OpenDocument file has no content.xml document part.'
        if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const xml = await contentFile.async('text')
        const parser = new DOMParser()
        const documentXml = parser.parseFromString(xml, 'application/xml')
        if (documentXml.querySelector('parsererror')) return 'NOVA could not parse this OpenDocument XML safely.'
        const paragraphs = Array.from(documentXml.getElementsByTagNameNS('*', 'p'))
        const headings = Array.from(documentXml.getElementsByTagNameNS('*', 'h'))
        const blocks = [...headings, ...paragraphs]
        const isSpreadsheet = attachment.mime.includes('spreadsheet') || /\.ods$/i.test(attachment.name)
        let extracted: string
        if (isSpreadsheet) {
          const rows = Array.from(documentXml.getElementsByTagNameNS('*', 'table-row')).slice(0, 200)
          extracted = rows.map((row) => {
            const cells = Array.from(row.children).filter((cell) =>
              cell.localName === 'table-cell' || cell.localName === 'covered-table-cell'
            ).slice(0, 50)
            return cells.map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim()).join('\t')
          }).filter((row) => row.replace(/\t/g, '').trim()).join('\n')
        } else {
          extracted = blocks.map((node) => (node.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
        }
        extracted = extracted.trim()
        if (!extracted) return 'The OpenDocument file has no readable text in its first content section.'
        const truncated = extracted.length > 8000 || (isSpreadsheet && documentXml.getElementsByTagNameNS('*', 'table-row').length > 200)
        return extracted.slice(0, 8000) + (truncated ? '\n\n[OpenDocument text preview limited to 8,000 characters and 200 spreadsheet rows.]' : '')
      } catch (error) {
        if (ctx.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
        return `Could not read the OpenDocument file: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    }

    const legacyOffice = /\.(doc|xls|ppt)$/i.test(attachment.name)
    if (legacyOffice) {
      const format = attachment.name.toLowerCase().endsWith('.doc') ? 'DOC' : attachment.name.toLowerCase().endsWith('.xls') ? 'XLS' : 'PPT'
      const modern = format === 'DOC' ? 'DOCX' : format === 'XLS' ? 'XLSX' : 'PPTX'
      return `NOVA cannot read the older ${format} format on this phone yet. Please save or export it as ${modern}, then attach the converted file. Your original file has not been changed.`
    }
    if (attachment.dataUrl) return `${attachment.name} is a binary file (${attachment.mime}, ${attachment.size ?? 0} bytes). NOVA can currently read text files (TXT, MD, CSV, TSV, JSON and common code formats), PDFs including scanned-page OCR, DOCX, XLSX, PPTX and images. This binary format is not supported for content reading yet.`
    return 'That file has no readable content on this phone.'
  }

  if (kind === 'image-to-pdf') {
    if (!attachment.dataUrl || !attachment.mime.startsWith('image/')) {
      return 'Image-to-PDF needs an image attachment. The attached file is available here; choose an image file.';
    }
    ctx.task.progress.push({ message: `Converting ${attachment.name} to PDF on this phone...` });
    const file = await imagePdfFile(`${base}.pdf`, attachment.dataUrl);
    ctx.files.push(file);
    return `Created ${file.name} from ${attachment.name}.`;
  }

  if (kind.startsWith('image-')) {
    if (!attachment.dataUrl || !attachment.mime.startsWith('image/')) {
      return 'That attachment is not an image. Image jobs need an image attachment.'
    }

    ctx.task.progress.push({ message: `Working on ${attachment.name} on this phone...` })
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const image = await loadImage(attachment.dataUrl)
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const { width, height, sx, sy, sw, sh, rotation } = imageGeometry(kind, image, args)

    const format = kind === 'image-convert'
      ? (['png', 'jpeg', 'webp'].includes(String(args.format)) ? String(args.format) : 'jpeg')
      : (attachment.mime.split('/')[1] === 'png' ? 'png' : 'jpeg')
    const quality = imageQuality(kind, args)

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return 'This WebView cannot draw the image.'
    if (format === 'jpeg') {
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
    }
    if (kind === 'image-crop') {
      context.drawImage(image, sx, sy, sw, sh, 0, 0, width, height)
    } else if (kind === 'image-rotate') {
      context.translate(width / 2, height / 2)
      context.rotate(rotation)
      context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2)
    } else {
      context.drawImage(image, 0, 0, width, height)
    }

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, `image/${format}`, quality)
    })
    if (!blob) return 'The image could not be written.'

    const extension = format === 'jpeg' ? 'jpg' : format
    const suffixByKind: Record<string, string> = {
      'image-compress': 'compressed',
      'image-resize': `${width}px`,
      'image-crop': 'cropped',
      'image-rotate': 'rotated',
    }
    const suffix = suffixByKind[kind] ?? extension
    const file = await binaryFile(`${base}-${suffix}.${extension}`, blob)
    ctx.files.push(file)

    const saved = Math.max(0, Math.round((1 - blob.size / Math.max(1, attachment.size || blob.size)) * 100))
    return `Created ${file.name} (${Math.round(blob.size / 1024)} KB${saved ? `, ${saved}% smaller` : ''}) at ${width}x${height}.`
  }

  if (kind === 'pdf-merge') {
    const pdfs = pdfAttachments(list)
    if (pdfs.length < 1) return 'PDF merge needs at least one PDF attachment.'
    if (pdfs.some((a) => !a.dataUrl)) {
      return 'A PDF attachment has no readable data on this phone. Attach the PDF again.'
    }

    ctx.task.progress.push({ message: `Merging ${pdfs.length} PDF(s) on this phone...` })
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')

    const { PDFDocument } = await import('pdf-lib')
    const merged = await PDFDocument.create()
    for (const att of pdfs) {
      if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
      const doc = await PDFDocument.load(dataUrlToBytes(att.dataUrl as string))
      const pages = await merged.copyPages(doc, doc.getPageIndices())
      for (const page of pages) merged.addPage(page)
    }

    const out = await merged.save()
    const file = await binaryFile('merged.pdf', new Blob([out.slice()], { type: 'application/pdf' }))
    ctx.files.push(file)
    return `Created ${file.name} with ${merged.getPageCount()} page(s) from ${pdfs.length} PDF(s).`
  }

  if (kind === 'pdf-split') {
    const pdfs = pdfAttachments(list)
    if (pdfs.length < 1) return 'PDF split needs a PDF attachment.'
    const att = pdfs[0]
    if (!att.dataUrl) return 'That PDF has no readable data on this phone.'
        const base = fileBase(att.name)


    ctx.task.progress.push({ message: `Splitting ${att.name} on this phone...` })
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')

    const { PDFDocument } = await import('pdf-lib')
    const doc = await PDFDocument.load(dataUrlToBytes(att.dataUrl))
    const total = doc.getPageCount()
    const spec = String(args.pages ?? '').trim()

    const parseIndices = (): number[] => {
      if (!spec) return doc.getPageIndices()
      const out: number[] = []
      for (const part of spec.split(',')) {
        const range = part.trim().match(/^(\d+)\s*-\s*(\d+)$/)
        if (range) {
          const start = Math.max(1, Number(range[1]))
          const end = Math.min(total, Number(range[2]))
          for (let p = start; p <= end; p += 1) out.push(p - 1)
        } else {
          const n = Number(part.trim())
          if (Number.isFinite(n) && n >= 1 && n <= total) out.push(n - 1)
        }
      }
      return [...new Set(out)].sort((a, b) => a - b)
    }

    const indices = parseIndices()
    if (!indices.length) return `That PDF has ${total} page(s). Use pages like "1,3-5".`

    if (!spec) {
      // Split every page into its own file.
      for (const index of indices) {
        if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const single = await PDFDocument.create()
        const [page] = await single.copyPages(doc, [index])
        single.addPage(page)
        const bytes = await single.save()
        const file = await binaryFile(`${base}-page-${index + 1}.pdf`, new Blob([bytes.slice()], { type: 'application/pdf' }))
        ctx.files.push(file)
      }
      return `Split ${att.name} into ${indices.length} page file(s).`
    }

    const extracted = await PDFDocument.create()
    const pages = await extracted.copyPages(doc, indices)
    for (const page of pages) extracted.addPage(page)
    const bytes = await extracted.save()
    const file = await binaryFile(`${base}-pages.pdf`, new Blob([bytes.slice()], { type: 'application/pdf' }))
    ctx.files.push(file)
    return `Created ${file.name} with ${indices.length} page(s) from ${att.name}.`
  }

  // Office editing uses the original ZIP package, not extracted plain text.
  // Handle it before the text-only guard so binary DOCX/XLSX/PPTX attachments
  // can reach editOfficeAttachment instead of being rejected as unreadable.
  if (kind === 'file-edit' || kind === 'text-replace' || kind === 'replace' || kind === 'edit') {
    const isDocx = attachment.mime.includes('wordprocessingml') || /\.docx$/i.test(attachment.name)
    const isXlsx = attachment.mime.includes('spreadsheetml') || /\.xlsx$/i.test(attachment.name)
    const isPptx = attachment.mime.includes('presentationml') || /\.pptx$/i.test(attachment.name)
    if (isDocx || isXlsx || isPptx) {
      const find = String(args.find ?? args.search ?? args.old ?? '')
      const replace = String(args.replace ?? args.replacement ?? args.new ?? '')
      if (!find) return 'Editing needs "find" text to replace.'
      ctx.task.progress.push({ message: `Editing ${attachment.name} on this phone...` })
      try {
        const edited = await editOfficeAttachment(attachment, base, find, replace)
        if (!edited) return 'This Office file could not be edited because its original file data is unavailable.'
        if (!edited.count) return 'That text was not found in the Office document.'
        ctx.files.push(edited.file)
        return `Created ${edited.file.name} with ${edited.count} replacement(s). The original Office package structure and formatting are preserved where supported; text replacements are limited to individual editable text runs.`
      } catch (error) {
        return `Could not edit the Office file: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    }
  }

  const text = attachment.text ?? ''
  if (!text.trim()) {
    if (/pdf$/i.test(attachment.mime) || /\.pdf$/i.test(attachment.name)) {
      return 'NOVA can extract PDF text with file-read. PDF page-content editing is not supported yet; text, CSV and JSON files can be edited.'
    }
    return 'That file has no readable text on this phone. A text, CSV or JSON file works here.'
  }

  ctx.task.progress.push({ message: `Processing ${attachment.name} on this phone...` })
  if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')

  if (kind === 'file-edit' || kind === 'text-replace' || kind === 'replace' || kind === 'edit') {
    const find = String(args.find ?? args.search ?? args.old ?? '')
    const replace = String(args.replace ?? args.replacement ?? args.new ?? '')
    if (!find) return 'Editing needs "find" text to replace.'

    const isDocx = attachment.mime.includes('wordprocessingml') || /\.docx$/i.test(attachment.name)
    const isXlsx = attachment.mime.includes('spreadsheetml') || /\.xlsx$/i.test(attachment.name)
    const isPptx = attachment.mime.includes('presentationml') || /\.pptx$/i.test(attachment.name)
    if (isDocx || isXlsx || isPptx) {
      try {
        const edited = await editOfficeAttachment(attachment, base, find, replace)
        if (!edited) return 'This Office file could not be edited because its original file data is unavailable.'
        if (!edited.count) return 'That text was not found in the Office document.'
        ctx.files.push(edited.file)
        return `Created ${edited.file.name} with ${edited.count} replacement(s). The original Office package structure and formatting are preserved where supported; text replacements are limited to individual editable text runs.`
      } catch (error) {
        return `Could not edit the Office file: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    }

    const count = text.split(find).length - 1
    if (!count) return 'That text was not found in the file.'
    const out = text.split(find).join(replace)
    const ext = attachment.name.match(/\.[a-z0-9]{1,8}$/i)?.[0] || '.txt'
    const file = await textFile(`${base}-edited${ext}`, out)
    ctx.files.push(file)
    return `Created ${file.name} with ${count} replacement(s).`
  }

  if (kind === 'json-format') {
    const parsed = JSON.parse(text) as unknown
    const body = String(args.format) === 'minify' ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2)
    const file = await textFile(`${base}-formatted.json`, body)
    ctx.files.push(file)
    return `Created ${file.name} (${body.length} characters).`
  }

  if (kind === 'csv-to-json' || kind === 'tsv-to-json') {
    const delimiter = kind === 'tsv-to-json' || /\.tsv$/i.test(attachment.name) ? '\t' : ','
    const parsed = parseDelimitedRows(text, delimiter)
    const records = parsed.rows.filter(row => row.some(value => value.trim()))
    if (records.length < 2) return `That ${delimiter === '\t' ? 'TSV' : 'CSV'} needs a header row and at least one data row.`
    const usedKeys = new Set<string>()
    const header = records[0].map((key, index) => {
      const baseKey = key.trim() || `column${index + 1}`
      let uniqueKey = baseKey
      let suffix = 2
      while (usedKeys.has(uniqueKey)) uniqueKey = `${baseKey}_${suffix++}`
      usedKeys.add(uniqueKey)
      return uniqueKey
    })
    const rows = records.slice(1).map(cells =>
      Object.fromEntries(Array.from({ length: Math.max(header.length, cells.length) }, (_, index) => {
        const key = header[index] || `column${index + 1}`
        return [key, cells[index] ?? '']
      }))
    )
    const file = await textFile(`${base}.json`, JSON.stringify(rows, null, 2))
    ctx.files.push(file)
    return `Created ${file.name} with ${rows.length} row(s)${parsed.truncated ? ' (preview capped at 5,000 rows and 100 columns; extra data was not included)' : ''}.`
  }

  if (kind === 'json-to-csv' || kind === 'json-to-tsv') {
    const parsed = JSON.parse(text) as unknown
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    if (!rows.length || typeof rows[0] !== 'object' || rows[0] === null || Array.isArray(rows[0])) return 'That JSON is not a list of records.'
    const selectedRows = rows.slice(0, 5000)
    const keys = [...new Set(selectedRows.flatMap((row) => row && typeof row === 'object' && !Array.isArray(row) ? Object.keys(row as Record<string, unknown>) : []))].slice(0, 100)
    if (!keys.length) return 'The JSON records contain no object fields to export.'
    const delimiter = kind === 'json-to-tsv' ? '\t' : ','
    const output = [keys.map(delimitedCell).join(delimiter), ...selectedRows.map((row) => keys.map((key) => delimitedCell(row && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>)[key] : '')).join(delimiter))].join('\n')
    const extension = delimiter === '\t' ? 'tsv' : 'csv'
    const file = await textFile(`${base}.${extension}`, output)
    ctx.files.push(file)
    const capped = rows.length > selectedRows.length || [...new Set(rows.flatMap((row) => row && typeof row === 'object' && !Array.isArray(row) ? Object.keys(row as Record<string, unknown>) : []))].length > keys.length
    return `Created ${file.name} with ${selectedRows.length} row(s)${capped ? ' (preview capped at 5,000 rows and 100 columns; extra data was not included)' : ''}.`
  }

  if (kind === 'text-uppercase') {
    const out = text.toUpperCase()
    const file = await textFile(`${base}-upper.txt`, out)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }
  if (kind === 'text-lowercase') {
    const out = text.toLowerCase()
    const file = await textFile(`${base}-lower.txt`, out)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }
  if (kind === 'text-titlecase') {
    const out = text.replace(/\b\w/g, (c) => c.toUpperCase())
    const file = await textFile(`${base}-title.txt`, out)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }
  if (kind === 'base64-encode') {
    const out = btoa(unescape(encodeURIComponent(text)))
    const file = await textFile(`${base}-base64.txt`, out)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }
  if (kind === 'base64-decode') {
    const out = decodeURIComponent(escape(atob(text.trim())))
    const file = await textFile(`${base}-decoded.txt`, out)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }
  if (kind === 'url-encode') {
    const out = encodeURIComponent(text)
    const file = await textFile(`${base}-url.txt`, out)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }
  if (kind === 'url-decode') {
    const out = decodeURIComponent(text.trim())
    const file = await textFile(`${base}-decoded.txt`, out)
    ctx.files.push(file)
    return `Created ${file.name}.`
  }

  return 'That file job is not supported on the phone yet. NOVA can: compress, convert, resize, crop and rotate images; merge or split PDFs; generate QR codes; format, convert and case-change text; and encode/decode text.'
}

function safeEvaluate(expression: string): number {
  const tokens = tokenizeMath(expression)
  let pos = 0
  const peek = () => tokens[pos]
  const next = () => tokens[pos++]

  function parseExpression(): number {
    let value = parseTerm()
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value
      const rhs = parseTerm()
      value = op === '+' ? value + rhs : value - rhs
    }
    return value
  }

  function parseTerm(): number {
    let value = parsePower()
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
      const op = next().value
      const rhs = parsePower()
      if (op === '*') value *= rhs
      else if (op === '/') value /= rhs
      else value %= rhs
    }
    return value
  }

  function parsePower(): number {
    const base = parseUnary()
    if (peek()?.type === 'op' && peek().value === '^') {
      next()
      const exponent = parsePower()
      return Math.pow(base, exponent)
    }
    return base
  }

  function parseUnary(): number {
    if (peek()?.type === 'op' && (peek().value === '-' || peek().value === '+')) {
      const op = next().value
      const value = parseUnary()
      return op === '-' ? -value : value
    }
    return parsePrimary()
  }

  function parsePrimary(): number {
    const token = peek()
    if (!token) throw new Error('Unexpected end of expression')
    if (token.type === 'number') {
      next()
      return token.value as number
    }
    if (token.type === 'paren' && token.value === '(') {
      next()
      const value = parseExpression()
      if (peek()?.type !== 'paren' || peek().value !== ')') throw new Error('Missing closing parenthesis')
      next()
      return value
    }
    if (token.type === 'ident') {
      const name = token.value as string
      next()
      const constants: Record<string, number> = { pi: Math.PI, e: Math.E }
      if (name in constants && !(peek()?.type === 'paren' && peek().value === '(')) return constants[name]
      if (peek()?.type === 'paren' && peek().value === '(') {
        next()
        const args: number[] = []
        if (!(peek()?.type === 'paren' && peek().value === ')')) {
          args.push(parseExpression())
          while (peek()?.type === 'comma') {
            next()
            args.push(parseExpression())
          }
        }
        if (peek()?.type !== 'paren' || peek().value !== ')') throw new Error('Missing closing parenthesis')
        next()
        const functions: Record<string, (...values: number[]) => number> = {
          sqrt: (x) => Math.sqrt(x),
          sin: (x) => Math.sin(x),
          cos: (x) => Math.cos(x),
          tan: (x) => Math.tan(x),
          log: (x) => Math.log(x),
          abs: (x) => Math.abs(x),
          round: (x) => Math.round(x),
          floor: (x) => Math.floor(x),
          ceil: (x) => Math.ceil(x),
          min: (...values) => Math.min(...values),
          max: (...values) => Math.max(...values),
          pow: (a, b) => Math.pow(a, b),
        }
        const fn = functions[name.toLowerCase()]
        if (!fn) throw new Error(`Unknown function: ${name}`)
        return fn(...args)
      }
      throw new Error(`Unknown identifier: ${name}`)
    }
    throw new Error(`Unexpected token: ${JSON.stringify(token)}`)
  }

  const result = parseExpression()
  if (pos !== tokens.length) throw new Error('Unexpected trailing tokens')
  return result
}

type MathToken = { type: 'number' | 'ident' | 'op' | 'paren' | 'comma'; value: string | number }

function tokenizeMath(expression: string): MathToken[] {
  const tokens: MathToken[] = []
  let i = 0
  while (i < expression.length) {
    const ch = expression[i]
    if (/\s/.test(ch)) { i += 1; continue }
    if (/[0-9.]/.test(ch)) {
      let j = i
      while (j < expression.length && /[0-9.]/.test(expression[j])) j += 1
      const raw = expression.slice(i, j)
      if (!/^\d*\.?\d+$/.test(raw)) throw new Error('Invalid number')
      tokens.push({ type: 'number', value: Number(raw) })
      i = j
      continue
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i
      while (j < expression.length && /[a-zA-Z0-9_]/.test(expression[j])) j += 1
      tokens.push({ type: 'ident', value: expression.slice(i, j) })
      i = j
      continue
    }
    if ('+-*/%^'.includes(ch)) { tokens.push({ type: 'op', value: ch }); i += 1; continue }
    if (ch === '(' || ch === ')') { tokens.push({ type: 'paren', value: ch }); i += 1; continue }
    if (ch === ',') { tokens.push({ type: 'comma', value: ',' }); i += 1; continue }
    throw new Error(`Unsupported character: ${ch}`)
  }
  return tokens
}

async function runLocalTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  try {
    const { logEvent } = await import('../services/auditLog')
    logEvent('tool', `${name}(${Object.keys(args).join(', ')})`)
  } catch {
    // audit logging is best-effort
  }
  if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
  if (name === 'generate_image') {
    if (!ctx.imageGenerationEnabled) return 'Image generation is disabled. Ask the user to enable NVIDIA image generation in NOVA Settings first. It may incur provider charges.'
    const prompt = String(args.prompt ?? '').trim()
    if (!prompt) return 'Describe the image you want me to generate.'
    ctx.task.progress.push({ message: 'Generating an image with NVIDIA FLUX. This may take a minute...' })
    try {
      const { generateNvidiaImage } = await import('../services/imageGeneration')
      const generated = await generateNvidiaImage({ prompt, apiKey: ctx.nvidiaApiKey, fetchImpl: ctx.fetchImpl, signal: ctx.signal })
      const file = await binaryFile('nova-generated-image.jpg', new Blob([generated.bytes.buffer.slice(generated.bytes.byteOffset, generated.bytes.byteOffset + generated.bytes.byteLength) as ArrayBuffer], { type: generated.mimeType }))
      ctx.files.push(file)
      return `Generated ${file.name} (1024 × 1024 JPEG). The image is attached as a file in this chat.`
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      return `Image generation failed: ${error instanceof Error ? error.message : 'Unknown provider error.'}`
    }
  }
  if (name === 'get_datetime') return localNow()
  if (name === 'device_status') {
    const platform = typeof navigator !== 'undefined' ? navigator.platform || 'unknown' : 'unknown'
    const online = typeof navigator !== 'undefined' ? navigator.onLine : false
    const language = typeof navigator !== 'undefined' ? navigator.language || 'unknown' : 'unknown'
    const native = (() => { try { return Boolean((globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) } catch { return false } })()
    return `NOVA runtime: ${native ? 'Android native app' : 'web preview'}; network: ${online ? 'online' : 'offline'}; platform: ${platform}; language: ${language}. Battery, storage and hardware diagnostics are not exposed by this tool yet.`
  }

  if (name === 'nova_capability_catalog') {
    const result = listNOVACapabilities({ category: String(args.category ?? ''), status: String(args.status ?? ''), query: String(args.query ?? '') })
    const summary = getNOVACapabilitySummary()
    const lines = result.map((item) => `- ${item.name} [${item.status}] — ${item.detail}`)
    return `NOVA capabilities: ${summary.implemented} implemented, ${summary.partial} partial, ${summary.planned} planned.\n${lines.join('\n') || 'No capabilities matched.'}`
  }

  if (name === 'get_task_status') {
    const id = String(args.task_id ?? '').trim()
    if (!id) return 'A task id is required.'
    const task = getChatTask(id)
    if (!task) return 'That task was not found or has expired.'
    const progress = task.progress.slice(-8).map((item) => item.message).join(' | ')
    return `Task ${task.id}: ${task.status}. ${progress || 'No progress details.'}${task.error ? ' Error: ' + task.error : ''}`
  }

  if (name === 'notification_status') {
    const [{ loadReminders }, { getPendingReminderIds, getBlockedReminderIds }] = await Promise.all([
      import('../services/reminderService'),
      import('../services/schedulerService'),
    ])
    const reminders = loadReminders()
    const [pending, blocked] = await Promise.all([getPendingReminderIds(), getBlockedReminderIds()])
    const active = reminders.filter((item) => !item.fired).length
    return `Saved reminders: ${reminders.length}; active reminders: ${active}; Android pending notifications: ${pending === null ? 'not available on this platform' : pending.length}; blocked notifications: ${blocked.length}.`
  }


  if (name === 'open_webpage') {
    const raw = String(args.url ?? '').trim()
    let url: URL
    try { url = new URL(raw) } catch { return 'That webpage address is not valid.' }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return 'Only normal HTTP or HTTPS webpages can be opened.'
    const { openExternalUrl } = await import('../services/nativeShell')
    await openExternalUrl(url.toString())
    return `Opened ${url.hostname} in the phone browser.`
  }

  if (name === 'list_attached_files') {
    const list = ctx.attachments?.length ? ctx.attachments : (ctx.attachment ? [ctx.attachment] : [])
    if (!list.length) return 'No files are attached to this conversation.'
    return list.map((file, index) => `${index + 1}. ${file.name} — ${file.mime || 'unknown type'} — ${Math.max(0, Number(file.size) || 0)} bytes`).join('\\n')
  }

  if (name === 'edit_office_document') {
    const list = ctx.attachments?.length ? ctx.attachments : (ctx.attachment ? [ctx.attachment] : [])
    const requested = String(args.file ?? '')
    const file = requested ? list.find((item) => item.name === requested) : list[0]
    if (!file) return requested ? `No attached file named ${requested}.` : 'Attach a DOCX, XLSX or PPTX file first.'
    if (!/\.docx$/i.test(file.name) && !/\.xlsx$/i.test(file.name) && !/\.pptx$/i.test(file.name)) return 'This tool edits DOCX, XLSX and PPTX attachments only.'
    return processAttachment('file-edit', { file: file.name, find: args.find, replace: args.replace }, ctx)
  }

  if (name === 'rotate_pdf_pages') {
    const list = ctx.attachments?.length ? ctx.attachments : (ctx.attachment ? [ctx.attachment] : [])
    const requested = String(args.file ?? '')
    const attachment = requested ? list.find((item) => item.name === requested) : list.find((item) => /\.pdf$/i.test(item.name))
    if (!attachment || !/\.pdf$/i.test(attachment.name)) return 'Attach a PDF file first, or specify its exact attached filename.'
    if (!attachment.dataUrl) return 'The PDF bytes are not available in this attachment.'
    const degrees = Number(args.degrees)
    if (![90, 180, 270].includes(degrees)) return 'Rotation must be 90, 180 or 270 degrees.'
    const { PDFDocument, degrees: pdfDegrees } = await import('pdf-lib')
    const document = await PDFDocument.load(dataUrlToBytes(attachment.dataUrl))
    const total = document.getPageCount()
    const rawPages = String(args.pages ?? '').trim()
    let indices = document.getPageIndices()
    if (rawPages) {
      const parsed = rawPages.split(',').map((value) => Number(value.trim()))
      if (!parsed.length || parsed.some((value) => !Number.isSafeInteger(value) || value < 1 || value > total)) return `Page selection must use page numbers between 1 and ${total}, separated by commas.`
      indices = [...new Set(parsed.map((value) => value - 1))]
    }
    for (const index of indices) {
      if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
      const page = document.getPage(index)
      const current = page.getRotation().angle
      page.setRotation(pdfDegrees((current + degrees) % 360))
    }
    const bytes = await document.save()
    const output = await binaryFile(`${fileBase(attachment.name)}-rotated.pdf`, new Blob([bytes.slice()], { type: 'application/pdf' }))
    ctx.files.push(output)
    return `Created ${output.name}; rotated ${indices.length} page(s) by ${degrees} degrees. The original PDF is unchanged.`
  }

  if (name === 'edit_pdf') {
    const list = ctx.attachments?.length ? ctx.attachments : (ctx.attachment ? [ctx.attachment] : [])
    const requested = String(args.file ?? '')
    const file = requested ? list.find((item) => item.name === requested) : list.find((item) => /\.pdf$/i.test(item.name))
    if (!file || !/\.pdf$/i.test(file.name)) return 'Attach a PDF file first, or specify its exact attached filename.'
    if (!file.dataUrl) return 'The PDF bytes are not available in this attachment.'
    const text = String(args.text ?? '').trim()
    if (!text) return 'Annotation text cannot be empty.'
    const pageNumber = Number.isSafeInteger(args.page) && Number(args.page) > 0 ? Number(args.page) : 1
    const x = Number.isFinite(Number(args.x)) ? Number(args.x) : 48
    const y = Number.isFinite(Number(args.y)) ? Number(args.y) : 48
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 20000 || y > 20000) return 'Annotation coordinates must be positive PDF points within the supported range.'
    ctx.task.progress.push({ message: `Adding a text annotation to ${file.name}...` })
    const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
    const document = await PDFDocument.load(dataUrlToBytes(file.dataUrl))
    if (pageNumber > document.getPageCount()) return `That PDF has only ${document.getPageCount()} page(s).`
    const page = document.getPage(pageNumber - 1)
    if (x >= page.getWidth() || y >= page.getHeight()) return `Annotation coordinates must be inside page ${pageNumber} (${Math.round(page.getWidth())} × ${Math.round(page.getHeight())} points).`
    const font = await document.embedFont(StandardFonts.Helvetica)
    page.drawText(text.slice(0, 2000), { x, y, size: 11, font, color: rgb(0.08, 0.18, 0.35), maxWidth: Math.max(1, page.getWidth() - x - 12) })
    const bytes = await document.save()
    const fileOut = await binaryFile(`${fileBase(file.name)}-annotated.pdf`, new Blob([bytes.slice()], { type: 'application/pdf' }))
    ctx.files.push(fileOut)
    return `Created ${fileOut.name} with an annotation on page ${pageNumber}. The original PDF was not changed.`
  }

  if (name === 'tap_active_control' || name === 'set_active_text') {
    try {
      const { getNovaAppControlStatus, tapNovaActiveControl, setNovaActiveText } = await import('../services/novaAppControl.ts')
      const status = await getNovaAppControlStatus()
      if (!status.enabled) return 'NOVA app interaction is not enabled. Ask the user to enable it in Android Accessibility settings first.'
      const label = String(args.label ?? '').trim()
      if (!label) return 'An exact visible control or field label is required.'
      const result = name === 'tap_active_control'
        ? await tapNovaActiveControl(label)
        : await setNovaActiveText(label, String(args.value ?? ''))
      return result.success ? result.message : `App interaction was not completed: ${result.message}`
    } catch (error) {
      return `App interaction failed: ${error instanceof Error ? error.message : 'native service error'}`
    }
  }

  if (name === 'scroll_active_app') {
    try {
      const { getNovaAppControlStatus, scrollNovaActiveApp } = await import('../services/novaAppControl.ts')
      const status = await getNovaAppControlStatus()
      if (!status.enabled) return 'NOVA app interaction is not enabled. Ask the user to enable it in Android Accessibility settings first.'
      const direction = String(args.direction ?? '')
      if (direction !== 'forward' && direction !== 'backward') return 'Scroll direction must be forward or backward.'
      const result = await scrollNovaActiveApp(direction)
      return result.success ? result.message : `Could not scroll the active app: ${result.message}`
    } catch (error) {
      return `App scrolling failed: ${error instanceof Error ? error.message : 'native service error'}`
    }
  }

  if (name === 'find_contacts') {
    try {
      const { findNovaContacts, requestNovaContactsPermission } = await import('../services/novaAppControl.ts')
      const permission = await requestNovaContactsPermission()
      if (permission.status !== 'granted') return 'Contacts permission was not granted. Ask the user to enable Contacts access in Android settings; do not request a phone number as a workaround.'
      const query = String(args.query ?? '').trim()
      if (!query) return 'A contact name is required.'
      const result = await findNovaContacts(query)
      if (!result.count) return `No contact matching "${query}" was found in the phone contacts.`
      return JSON.stringify(result)
    } catch (error) {
      return `Contact lookup failed: ${error instanceof Error ? error.message : 'native service error'}`
    }
  }

  if (name === 'app_control_status' || name === 'inspect_active_app' || name === 'enable_app_control') {
    try {
      const { getNovaAppControlStatus, inspectNovaActiveApp, openNovaAccessibilitySettings } = await import('../services/novaAppControl.ts')
      if (name === 'enable_app_control') {
        await openNovaAccessibilitySettings()
        return 'Opened Android Accessibility settings. Ask the user to enable NOVA app interaction, then check app_control_status again. Do not claim access is enabled yet.'
      }
      const status = await getNovaAppControlStatus()
      if (!status.enabled) return 'NOVA app interaction is not enabled. Explain that the user must enable it in Android Accessibility settings, and offer to open those settings.'
      if (name === 'app_control_status') return 'NOVA app interaction is enabled. Visible-screen inspection is available when the user requests it.'
      const screen = await inspectNovaActiveApp()
      return JSON.stringify(screen)
    } catch (error) {
      return `NOVA app inspection is unavailable: ${error instanceof Error ? error.message : 'native service error'}`
    }
  }

  if (name === 'open_installed_app') {
    const app = String(args.app ?? '').trim()
    if (!app) return 'Tell me which app to open.'
    const id = `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    ctx.actions.push({ id, kind: 'open_app', summary: phoneSummary('open_app', { app }), params: { app }, approvalToken: `local-${id}`, runNow: true })
    ctx.task.progress.push({ message: `Opening installed app: ${app}...` })
    return `Opening ${app} now.`
  }


  if (name === 'calculate') {
    const expression = String(args.expression ?? '').trim()
    if (!expression) return 'A calculation needs an expression.'
    try {
      const result = safeEvaluate(expression)
      if (typeof result !== 'number' || !Number.isFinite(result)) return 'That did not evaluate to a number.'
      return `${expression} = ${result}`
    } catch (error) {
      return `Could not calculate: ${error instanceof Error ? error.message : 'invalid expression'}`
    }
  }

  if (name === 'convert_units') {
    const value = Number(args.value)
    const from = String(args.from ?? '').trim().toLowerCase()
    const to = String(args.to ?? '').trim().toLowerCase()
    if (!Number.isFinite(value)) return 'A number is needed.'
    if (!from || !to) return 'Both "from" and "to" units are needed.'

    const length: Record<string, number> = { m: 1, cm: 0.01, mm: 0.001, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 }
    const weight: Record<string, number> = { mg: 0.000001, g: 0.001, kg: 1, lb: 0.45359237, oz: 0.028349523125 }
    const volume: Record<string, number> = { ml: 0.001, l: 1, gal: 3.785411784, cup: 0.2365882365 }

    let result: number | null = null
    if (length[from] && length[to]) {
      result = (value * length[from]) / length[to]
    } else if (weight[from] && weight[to]) {
      result = (value * weight[from]) / weight[to]
    } else if (volume[from] && volume[to]) {
      result = (value * volume[from]) / volume[to]
    } else if ((from === 'c' || from === 'f' || from === 'k') && (to === 'c' || to === 'f' || to === 'k')) {
      let celsius = value
      if (from === 'f') celsius = (value - 32) * (5 / 9)
      if (from === 'k') celsius = value - 273.15
      if (to === 'c') result = celsius
      if (to === 'f') result = celsius * (9 / 5) + 32
      if (to === 'k') result = celsius + 273.15
    }

    if (result === null) return `Cannot convert from ${from} to ${to}.`
    return `${value} ${from} = ${result} ${to}`
  }

  if (name === 'generate_password') {
    const length = Math.min(64, Math.max(4, Number(args.length) || 16))
    const symbols = args.symbols !== false
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' + (symbols ? '!@#$%^&*()-_=+[]{}' : '')
    const bytes = new Uint8Array(length)
    crypto.getRandomValues(bytes)
    let password = ''
    for (let i = 0; i < length; i += 1) password += chars[bytes[i] % chars.length]
    return password
  }

  if (name === 'hash_text') {
    const text = String(args.text ?? '')
    const algorithm = String(args.algorithm ?? 'sha256').toLowerCase()
    const algoMap: Record<string, string> = { sha1: 'SHA-1', sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512' }
    const algo = algoMap[algorithm]
    if (!algo) return 'Supported algorithms: sha1, sha256, sha384, sha512.'
    const digest = await crypto.subtle.digest(algo, new TextEncoder().encode(text))
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    return `${algorithm}: ${hex}`
  }

  if (name === 'uuid_generate') {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0'))
    return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`
  }

  if (name === 'random_number') {
    const min = Number.isFinite(Number(args.min)) ? Number(args.min) : 0
    const max = Number.isFinite(Number(args.max)) ? Number(args.max) : 1
    const lo = Math.min(min, max)
    const hi = Math.max(min, max)
    if (args.integer === true) return String(Math.floor(Math.random() * (hi - lo + 1)) + lo)
    return String(Math.random() * (hi - lo) + lo)
  }

  if (name === 'text_stats') {
    const text = String(args.text ?? '')
    const words = text.trim() ? text.trim().split(/\s+/).length : 0
    const chars = text.length
    const lines = text ? text.split(/\r?\n/).length : 0
    const sentences = text.trim() ? text.split(/[.!?]+/).filter((s) => s.trim()).length : 0
    return `words: ${words}, characters: ${chars}, lines: ${lines}, sentences: ${sentences}`
  }

  if (name === 'get_weather') {
    const city = String(args.city ?? '').trim()
    if (!city) return 'A city is needed.'
    ctx.task.progress.push({ message: `Looking up weather for ${city}...` })
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`
    const geoRes = await ctx.fetchImpl(geoUrl, { signal: ctx.signal })
    if (!geoRes.ok) return `Could not find ${city}.`
    const geo = (await geoRes.json()) as { results?: { latitude: number; longitude: number; name: string; country?: string }[] }
    const place = geo.results?.[0]
    if (!place) return `Could not find ${city}.`
    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code`
    const weatherRes = await ctx.fetchImpl(weatherUrl, { signal: ctx.signal })
    if (!weatherRes.ok) return 'Weather service failed.'
    const w = (await weatherRes.json()) as { current?: { temperature_2m: number; relative_humidity_2m: number; wind_speed_10m: number; weather_code: number } }
    const c = w.current
    if (!c) return 'No weather data.'
    return `${place.name}${place.country ? ', ' + place.country : ''}: ${c.temperature_2m}°C, humidity ${c.relative_humidity_2m}%, wind ${c.wind_speed_10m} km/h (code ${c.weather_code})`
  }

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
      signal: ctx.signal,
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
      signal: ctx.signal,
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

  if (name === 'plan_task') {
    const goal = String(args.goal ?? '').trim()
    const steps = Array.isArray(args.steps) ? args.steps.map((s) => String(s).trim()).filter(Boolean) : []
    if (!steps.length) return 'A plan needs at least one step.'
    const plan = `Goal: ${goal || 'Task'}\n\n` + steps.map((step, index) => `${index + 1}. ${step}`).join('\n')
    ctx.task.progress.push({ message: `Plan created: ${steps.length} step(s).` })
    ctx.task.plan = { goal: goal || 'Task', steps, completed: [] }
    return plan
  }

  if (name === 'complete_step') {
    const plan = ctx.task.plan
    if (!plan) return 'No active plan. Create one with plan_task first.'
    const step = Number(args.step)
    if (!Number.isFinite(step) || step < 1 || step > plan.steps.length) return 'Invalid step number.'
    if (!plan.completed.includes(step)) plan.completed.push(step)
    const remaining = plan.steps.filter((_, i) => !plan.completed.includes(i + 1))
    return `Completed step ${step}. ${remaining.length} step(s) remaining.`
  }

  if (name === 'resume_plan') {
    const plan = ctx.task.plan
    if (!plan) return 'No active plan.'
    return `Goal: ${plan.goal}\n\n` + plan.steps.map((step, i) => `${plan.completed.includes(i + 1) ? '[x]' : '[ ]'} ${i + 1}. ${step}`).join('\n')
  }

  if (name === 'schedule_reminder') {
    const { scheduleReminderWithDelivery } = await import('../services/reminderService')
    const title = String(args.title ?? '').trim().slice(0, 120)
    if (!title) return 'A reminder needs a title.'
    const whenRaw = String(args.when ?? '').trim()
    const when = /^\\d+$/.test(whenRaw)
      ? Date.now() + Number(whenRaw) * 60_000
      : Date.parse(whenRaw)
    if (!Number.isFinite(when) || when <= Date.now()) return 'Reminder time must be in the future.'
    try {
      const { scheduleReminder: scheduleNative } = await import('../services/schedulerService')
      const reminder = await scheduleReminderWithDelivery(title, when, async (nativeId, triggerAt, notificationTitle, body) => {
        return await scheduleNative(nativeId, triggerAt, notificationTitle, body)
      })
      const deliveryNote = reminder.exact
        ? ' Android accepted exact alarm scheduling.'
        : ' Android may delay delivery because this alarm is inexact or exact-alarm access is unavailable.'
      return `Scheduled reminder "${reminder.title}" for ${new Date(reminder.when).toLocaleString()}.${deliveryNote}`
    } catch (error) {
      return `Could not schedule that reminder: ${error instanceof Error ? error.message : 'Android notification scheduling failed.'} No reminder was saved.`
    }
  }

  if (name === 'list_reminders') {
    const { loadReminders } = await import('../services/reminderService')
    const reminders = loadReminders()
    if (!reminders.length) return 'No reminders scheduled.'
    return reminders.map((r) => `${r.fired ? '[x]' : '[ ]'} ${r.title} — ${new Date(r.when).toLocaleString()} (id: ${r.id})`).join('\\n')
  }

  if (name === 'cancel_reminder') {
    const { loadReminders, cancelReminder } = await import('../services/reminderService')
    const requestedId = String(args.id ?? '').trim()
    const requestedTitle = String(args.title ?? '').trim().toLowerCase()
    const reminders = loadReminders()
    const target = reminders.find((r) => requestedId && r.id === requestedId)
      || reminders.find((r) => requestedTitle && r.title.toLowerCase() === requestedTitle)
    if (!target) return 'I could not find that reminder.'
    const nativeId = Array.from(target.id).reduce((hash, char) => ((hash * 31) + char.charCodeAt(0)) >>> 0, 7) % 2147483647
    try {
      const { cancelReminder: cancelNative } = await import('../services/schedulerService')
      await cancelNative(nativeId)
    } catch (error) {
      return `Could not cancel Android notification: ${error instanceof Error ? error.message : 'unknown error'}. The reminder remains saved.`
    }
    cancelReminder(target.id)
    return `Cancelled reminder "${target.title}".`
  }

  if (name === 'remember_preference') {
    const content = String(args.content ?? '').trim()
    if (!content) return 'Nothing to remember.'
    const { saveMemory } = await import('./memoryManager.ts')
    try {
      const memory = saveMemory(content)
      return `Saved this preference to NOVA's on-device memory: "${memory.content}".`
    } catch (error) {
      return error instanceof Error ? error.message : 'NOVA could not save that memory.'
    }
  }

  if (name === 'kb_add') {
    const { addEntry } = await import('../services/knowledgeBase')
    const entry = addEntry(String(args.title ?? 'Untitled'), String(args.text ?? ''))
    return `Saved "${entry.title}" to the knowledge base.`
  }

  if (name === 'kb_search') {
    const { searchKB } = await import('../services/knowledgeBase')
    const results = searchKB(String(args.query ?? ''))
    if (!results.length) return 'No matching knowledge base entries.'
    return results
      .map((r) => `**${r.title}** (score ${r.score})\n${r.snippet}`)
      .join('\n\n')
  }

  if (name === 'redact_text') {
    const { redact } = await import('../services/privacyVault')
    return redact(String(args.text ?? ''))
  }

  if (name === 'vault_save') {
    const { saveSecret } = await import('../services/privacyVault')
    await saveSecret(String(args.name ?? ''), String(args.value ?? ''), String(args.passphrase ?? ''))
    return `Encrypted and stored "${args.name}".`
  }

  if (name === 'vault_get') {
    const { getSecret } = await import('../services/privacyVault')
    const value = await getSecret(String(args.name ?? ''), String(args.passphrase ?? ''))
    return value === null ? 'Not found or wrong passphrase.' : value
  }

  if (name === 'audit_log') {
    const { recentEvents } = await import('../services/auditLog')
    const events = recentEvents(20)
    if (!events.length) return 'No recent actions.'
    return events.map((e) => `${new Date(e.at).toLocaleString()} — ${e.kind}: ${e.summary}`).join('\n')
  }

  if (name === 'install_plugin') {
    const { installPack } = await import('../services/pluginPacks')
    const pack = installPack(String(args.json ?? ''))
    return `Saved prompt-and-tool-hint pack "${pack.name}" (${pack.prompts.length} prompts, ${pack.tools.length} tool hints). This does not add executable tools or external connections.`
  }

  if (name === 'list_plugins') {
    const { listPacks } = await import('../services/pluginPacks')
    const packs = listPacks()
    return packs.length ? packs.map((p) => `${p.name}: ${p.description}`).join('\n') : 'No plugins installed.'
  }

  if (name === 'run_code') {
    const { runExpression } = await import('../services/codeSandbox')
    return String(runExpression(String(args.code ?? '')))
  }

  if (name === 'shared_context') {
    const { consumeSharedContext } = await import('../services/sharedContext')
    const shared = consumeSharedContext()
    return shared || 'No shared text available.'
  }

  if (name === 'process_attachment') {
    return processAttachment(String(args.kind ?? ''), args, ctx)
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
    const values = Array.isArray(args.values) ? args.values.map((v) => Number(v)) : []
    if (!labels.length || labels.length !== values.length) {
      return 'A chart needs the same number of labels and values.'
    }
    if (labels.length > 100) {
      return 'A chart is limited to 100 data points. Please split the data into smaller charts.'
    }
    if (values.some((value) => !Number.isFinite(value))) {
      return 'Chart values must all be finite numbers.'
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
    const file = await audioFile(text, ctx.fishKey, ctx.voice, ctx.fetchImpl, args.filename, ctx.signal)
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
      // The model flag is used only to distinguish a direct send command from a draft-only request.
      sendNow: args.send_now === true,
      approvalToken: `local-${id}`,
    }

    drafts.set(id, draft)
    ctx.pendingDrafts.push(draft)
    try {
      recordLocalDraftHistory({
        id,
        kind: draft.kind,
        status: 'started',
        at: Date.now(),
        attachmentCount: draft.attachments?.length || 0,
      })
    } catch {
      // History must never block draft preparation.
    }
    return draft.sendNow
      ? `The user explicitly requested this ${kind} to ${to}. Starting the available send or app-handoff path now; report accurately if the external app still requires the user to tap Send.`
      : `Prepared a ${kind} draft for ${to}. It has not been sent.`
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
      // The model's run_now flag is advisory only. Direct execution requires
      // a deterministic match against the latest user request.
      runNow: isExplicitPhoneActionRequest(ctx.userRequest, kind),
    }

    ctx.actions.push(action)

    if (action.runNow) {
      ctx.task.progress.push({ message: `Running: ${action.summary}...` })
      return `Prepared and queued to run now: ${action.summary}. Report it in one short line.`
    }

    ctx.task.progress.push({ message: 'Waiting for the user to confirm the phone action.' })
    return `Prepared: ${action.summary}. The app will ask the user before it runs.`
  }

  return `Unknown tool: ${name}`
}

type ToolCall = { id: string; name: string; arguments: string }

function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function retryDelay(response: Response): number {
  const retryAfter = response.headers.get('retry-after')
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(3000, Math.round(seconds * 1000))
    const date = Date.parse(retryAfter)
    if (Number.isFinite(date)) return Math.min(3000, Math.max(0, date - Date.now()))
  }
  return 1000
}


/** Reduce vision input tokens: send only the newest image question and a small JPEG. */
async function prepareVisionMessages(messages: { role: string; content: unknown }[]) {
  const latestUser = [...messages].reverse().find((message) =>
    message.role === 'user' && Array.isArray(message.content) &&
    message.content.some((part) => Boolean(part && typeof part === 'object' && (part as { type?: unknown }).type === 'image_url'))
  )
  if (!latestUser || !Array.isArray(latestUser.content)) return messages.slice(-2)

  const parts: { type: string; text?: string; image_url?: { url: string; detail: string } }[] = []
  for (const raw of latestUser.content) {
    if (!raw || typeof raw !== 'object') continue
    const part = raw as { type?: unknown; text?: unknown; image_url?: { url?: unknown } }
    if (part.type === 'text' && typeof part.text === 'string') {
      parts.push({ type: 'text', text: part.text.slice(0, 1500) })
    } else if (part.type === 'image_url' && typeof part.image_url?.url === 'string' && !parts.some((item) => item.type === 'image_url')) {
      let optimized = part.image_url.url
      try {
        const image = await loadImage(optimized)
        const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight))
        const width = Math.max(1, Math.round(image.naturalWidth * scale))
        const height = Math.max(1, Math.round(image.naturalHeight * scale))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (context) {
          context.drawImage(image, 0, 0, width, height)
          optimized = canvas.toDataURL('image/jpeg', 0.62)
        }
      } catch {
        // Preserve the original if WebView image decoding is unavailable.
      }
      parts.push({ type: 'image_url', image_url: { url: optimized, detail: 'low' } })
    }
  }
  if (!parts.some((part) => part.type === 'image_url')) return messages.slice(-2)
  return [
    { role: 'system', content: 'You are NOVA. Answer the user\'s question about the supplied image accurately and concisely. If unclear, say so. Do not use tools.' },
    { role: 'user', content: parts },
  ]
}

async function callGroq({
  messages,
  apiKey,
  nvidiaApiKey = '',
  fetchImpl,
  signal,
  onDelta,
  vision = false,
}: {
  messages: unknown[]
  vision?: boolean
  apiKey: string
  nvidiaApiKey?: string
  fetchImpl: typeof fetch
  signal: AbortSignal
  onDelta: (text: string) => void
}): Promise<{ reply: string; model: string; toolCalls: ToolCall[] }> {
  if (vision && !apiKey) throw new Error('Image understanding needs a configured Groq vision key. Nemotron Lightning is a text-only model.')
  const useNvidia = Boolean(nvidiaApiKey) && !vision
  const providerKey = useNvidia ? nvidiaApiKey : apiKey
  let model = useNvidia ? NVIDIA_MODEL : (vision ? VISION_MODEL : DEFAULT_MODEL)
  const send = (chosen: string) =>
    fetchImpl(useNvidia ? NVIDIA_URL : GROQ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${providerKey}`, 'Content-Type': 'application/json' },
      // NVIDIA's hosted Nemotron endpoint is OpenAI-compatible and supports function calling.
      // Vision requests omit the large general-agent tool schema to save tokens.
      body: JSON.stringify({ model: chosen, messages, ...(!vision ? { tools: TOOLS, tool_choice: 'auto' } : {}), stream: true, temperature: useNvidia ? 1 : 0.6, ...(useNvidia ? { top_p: 0.95, max_tokens: 8192, reasoning_budget: 4096, chat_template_kwargs: { enable_thinking: true } } : {}) }),
      signal,
    })

  let response = await send(model)

  // Groq can briefly rate-limit requests. Honour Retry-After once before
  // switching models; retrying immediately only creates another avoidable 429.
  if (response.status === 429) {
    const delay = retryDelay(response)
    await waitForRetry(delay, signal)
    response = await send(model)
  }

  if (!useNvidia && !vision && !response.ok && response.status !== 401 && response.status !== 403) {
    model = model === DEFAULT_MODEL ? FALLBACK_MODEL : DEFAULT_MODEL
    response = await send(model)
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    if (response.status === 429) {
      let reason = ''
      try {
        const parsed = JSON.parse(detail)
        reason = String(parsed?.error?.message ?? parsed?.message ?? '')
      } catch {
        reason = ''
      }
      const isTokenLimit = /tokens per minute|TPM|rate limit/i.test(reason)
      throw new Error(isTokenLimit
        ? `${useNvidia ? 'NVIDIA' : 'Groq'} is temporarily at its token limit. Your attachment is still selected; wait a little and send the request again. You do not need to attach the file again.`
        : `${useNvidia ? 'NVIDIA' : 'Groq'} is temporarily rate-limiting requests. Wait a little and try again. Your attachment is still selected; you do not need to attach it again.`)
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(`${useNvidia ? 'NVIDIA' : 'Groq'} rejected the API key. Check the ${useNvidia ? 'NVIDIA' : 'Groq'} key in NOVA settings.`)
    }
    throw new Error(`Groq HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
  }

  const reader = response.body?.getReader()
  if (!reader) throw new Error('Groq returned no stream')

  const decoder = new TextDecoder()
  let buffer = ''
  let reply = ''
  const calls: ToolCall[] = []
  const maxReplyChars = 200000
  const maxToolCalls = 8
  const maxToolArgumentChars = 200000
  const maxToolNameChars = 200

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
        const remaining = maxReplyChars - reply.length
        if (remaining > 0) {
          reply += delta.content.slice(0, remaining)
          onDelta(reply)
        }
      }

      for (const call of delta?.tool_calls || []) {
        if (!call || typeof call !== 'object') continue
        const index = typeof call.index === 'number' && Number.isSafeInteger(call.index) ? call.index : calls.length        // Provider-controlled indexes must never create sparse, unbounded arrays.
        if (index < 0 || index >= maxToolCalls) continue
        const slot = (calls[index] ??= { id: '', name: '', arguments: '' })
        if (typeof call.id === 'string' && call.id) slot.id = call.id.slice(0, 200)
        if (typeof call.function?.name === 'string' && call.function.name) {
          slot.name = call.function.name.slice(0, maxToolNameChars)
        }
        if (typeof call.function?.arguments === 'string') {
          const room = maxToolArgumentChars - slot.arguments.length
          if (room > 0) slot.arguments += call.function.arguments.slice(0, room)
        }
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
  nvidiaApiKey?: string
  tavilyKey?: string
  fishKey?: string
  voice?: string
  imageGenerationEnabled?: boolean
  fetchImpl: typeof fetch
  attachment?: Attachment
  attachments?: Attachment[]
}

/** Starts the same kind of task the server used to run and returns its id at once. */
export function startChatTask({ messages, memories = [], apiKey, nvidiaApiKey = '', tavilyKey = '', fishKey = '', voice = '', imageGenerationEnabled = false, fetchImpl, attachment, attachments }: StartChatTaskOptions): string {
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
  saveTaskCheckpoint({ id, createdAt: task.createdAt, updatedAt: Date.now(), progressCount: task.progress.length })

  const controller = new AbortController()
  controllers.set(id, controller)

  void (async () => {
    try {
      const hasVisionInput = messages.some((message) => {
        if (!message || typeof message !== 'object') return false
        const content = (message as { content?: unknown }).content
        return Array.isArray(content) && content.some((part) =>
          Boolean(part && typeof part === 'object' && (part as { type?: unknown }).type === 'image_url')
        )
      })
      const attachedFiles = attachments?.length ? attachments : (attachment ? [attachment] : [])
      const hasNonImageAttachments = attachedFiles.some((file) => !file.mime.startsWith('image/'))
      const hasMixedVisionAndFiles = hasVisionInput && hasNonImageAttachments
      const conversation: { role: string; content: unknown; tool_calls?: unknown; tool_call_id?: string }[] =
        buildMessages(messages, memories)

      if (!conversation.some((message) => message.role === 'user')) {
        throw new Error('A user message is required.')
      }

      const ctx: ToolContext = {
    fetchImpl,
    signal: controller.signal,
    tavilyKey,
    task,
    cards: [],
    actions: [],
    sources: [],
    files: [],
    pendingDrafts: [],
    fishKey,
    voice,
    nvidiaApiKey,
    imageGenerationEnabled,
    userRequest: textOf((([...messages].reverse().find((message) => (message as { role?: unknown })?.role === 'user') as { content?: unknown } | undefined)?.content)),
    ...(attachment ? { attachment } : {}),
    ...(attachments && attachments.length ? { attachments } : {}),
  }

      let reply = ''
      let model = DEFAULT_MODEL
      let reachedToolRoundLimit = false
      const toolOutcomes: { name: string; ok: boolean; detail?: string }[] = []

      // Deterministic file actions must not depend on the language model choosing
      // a tool. In particular, the configured Groq text model cannot inspect image
      // pixels, but image-to-PDF needs no visual reasoning at all.
      const latestUserText = [...messages].reverse().find((message) => {
        const item = message as { role?: unknown }
        return item?.role === 'user'
      })
      const latestRequest = textOf((latestUserText as { content?: unknown } | undefined)?.content).trim()
      // Read attached files deterministically for explicit inspection requests.
      // This prevents the language model from asking for a file that is already
      // present in the request, and gives it bounded extracted text as context.
      const asksToInspectAttachment = attachedFiles.length > 0 &&
        /\b(read|summari[sz]e|analyse|analyze|review|inspect|extract|describe|explain|tell me about)\b|\bwhat(?:'s| is| does)\b.*\b(?:in|inside|this|that|it|file|document|attachment|pdf|spreadsheet|presentation|image|contain|say|show)\b/i.test(latestRequest) &&
        !/\b(create|write|generate|edit|replace|convert|merge|split|rotate|compress)\b/i.test(latestRequest)
      if (asksToInspectAttachment) {
        task.progress.push({ message: 'Reading the attached file(s) on this phone...' })
        const extractedFiles: string[] = []
        for (const file of attachedFiles) {
          if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
          const extracted = await processAttachment('file-read', { file: file.name }, ctx)
          extractedFiles.push('FILE: ' + file.name + '\n' + extracted)
        }
        conversation.splice(1, 0, {
          role: 'system',
          content: 'The user already attached the following file(s). NOVA has attempted to read them on-device. Use the extracted content below to answer the request. Do not ask the user to attach these files again. If an extraction warning or unsupported-format message appears, explain that limitation honestly.\n\n' + extractedFiles.join('\n\n---\n\n'),
        })
      }

      const needsExecutionPlan = shouldCreateExecutionPlan(latestRequest, attachedFiles.length)
      if (needsExecutionPlan) {
        task.plan = createExecutionPlan(latestRequest || 'Complete the requested task')
        task.progress.push({ message: 'Plan created: understand, execute, then verify.' })
        completeExecutionPlanStep(task, 1)
        conversation.splice(1, 0, {
          role: 'system',
          content: 'NOVA has already created this execution plan: ' + task.plan.steps.map((step, index) => (index + 1) + '. ' + step).join('; ') + '. Do not create a duplicate plan. Carry out the request, then verify the actual tool results before reporting completion.',
        })
      }
      // File operations must be routed to the on-device processor before any
      // vision-model request. The composer may send image bytes inside the
      // message content instead of the separate attachment field.
      const asksImageToPdf =
        /\bpdf\b/i.test(latestRequest) &&
        /\b(convert|make|create|save|export|into|to|aakku|akku|aakk)\b/i.test(latestRequest)
      const messageImages: Attachment[] = messages.flatMap((message, messageIndex) => {
        if (messageIndex !== messages.length - 1 || !message || typeof message !== 'object') return []
        const content = (message as { content?: unknown }).content
        if (!Array.isArray(content)) return []
        return content.flatMap((part, index) => {
          if (!part || typeof part !== 'object') return []
          const imageUrl = (part as { type?: unknown; image_url?: { url?: unknown } }).image_url?.url
          if ((part as { type?: unknown }).type !== 'image_url' || typeof imageUrl !== 'string' ||
              !/^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(imageUrl)) return []
          const mime = /^data:([^;,]+)/i.exec(imageUrl)?.[1] || 'image/jpeg'
          return [{ name: `attached-image-${index + 1}.${mime.split('/')[1] === 'jpeg' ? 'jpg' : mime.split('/')[1]}`, mime, dataUrl: imageUrl }]
        })
      })
      const attachedImages = [
        ...attachedFiles.filter((file) => file.mime.startsWith('image/') && !!file.dataUrl),
        ...messageImages,
      ]

      if (asksImageToPdf && attachedImages.length) {
        task.progress.push({ message: 'Converting the attached image to PDF on this phone...' })
        const initialFileCount = ctx.files.length
        for (const image of attachedImages) {
          if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
          const result = await processAttachment('image-to-pdf', { file: image.name }, ctx)
          if (ctx.files.length === initialFileCount) {
            throw new Error(result || `Could not convert ${image.name} to PDF.`)
          }
        }
        const createdFiles = ctx.files.slice(initialFileCount)
        reply = createdFiles.length === 1
          ? `Done. I converted the attached image into ${createdFiles[0].name}.`
          : `Done. I converted ${createdFiles.length} attached images into PDF files.`
        task.status = 'completed'
        task.partial = ''
        task.progress.push({ message: 'Done.' })
        task.result = {
          reply,
          model: 'NOVA on-device file processor',
          files: ctx.files,
        }
        return
      }

      // For mixed image + document requests, first inspect the image with the
      // vision model, then hand its findings to the normal tool-enabled agent.
      // Image bytes are removed before the text-model request.
      let useVisionForThisTask = hasVisionInput
      if (hasMixedVisionAndFiles) {
        task.progress.push({ message: 'NOVA is inspecting the image before processing the attached document...' })
        const visual = await callGroq({
          messages: await prepareVisionMessages(conversation),
          apiKey,
          nvidiaApiKey,
          fetchImpl,
          signal: controller.signal,
          onDelta: (text) => { task.partial = text },
          vision: true,
        })
        if (controller.signal.aborted) {
          task.status = 'cancelled'
          task.partial = ''
          return
        }
        const visualSummary = visual.reply.trim() || 'The image model could not provide a clear description.'
        for (const message of conversation) {
          if (!Array.isArray(message.content)) continue
          const textParts = message.content.filter((part) =>
            Boolean(part && typeof part === 'object' && (part as { type?: unknown }).type === 'text')
          )
          message.content = textParts.length
            ? textParts.map((part) => (part as { text?: string }).text ?? '').join(' ')
            : '[Image supplied separately; visual summary is provided in system context.]'
        }
        conversation.splice(1, 0, {
          role: 'system',
          content: `Image analysis from NOVA's vision model: ${visualSummary}. The user also attached these non-image files: ${attachedFiles.filter((file) => !file.mime.startsWith('image/')).map((file) => file.name).join(', ')}. Use process_attachment to read or edit the relevant attached document when the request requires it. Do not ask the user to attach it again.`,
        })
        model = visual.model
        useVisionForThisTask = false
      }

      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        task.partial = ''
        reply = ''

        if (round > 0) {
          task.progress.push({ message: 'NOVA is thinking about the results...' })
        }

        const requestMessages = useVisionForThisTask
          ? await prepareVisionMessages(conversation)
          : conversation
        const answer = await callGroq({
          messages: requestMessages,
          apiKey,
          nvidiaApiKey,
          fetchImpl,
          signal: controller.signal,
          onDelta: (text) => {
            task.partial = text
          },
          vision: useVisionForThisTask,
        })

        reply = answer.reply
        model = answer.model

        if (controller.signal.aborted) {
          task.status = 'cancelled'
          task.partial = ''
          return
        }

        if (!answer.toolCalls.length) break
        if (round === MAX_TOOL_ROUNDS) {
          reachedToolRoundLimit = true
          task.progress.push({ message: 'The execution limit was reached before NOVA could verify the final result.' })
          break
        }

        conversation.push({
          role: 'assistant',
          content: reply,
          tool_calls: answer.toolCalls.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments || '{}' },
          })),
        })

        const selfReporting = new Set(['web_search', 'fetch_url', 'process_attachment', 'create_audio', 'propose_phone_action'])
        const toolRuns: { output: string; files: LocalFile[]; cards: LocalCard[]; actions: LocalPhoneAction[]; sources: { title: string; url: string }[]; pendingDrafts: LocalDraft[]; ok: boolean }[] = []
        // Preserve the model's declared order because later steps may depend on earlier outputs.
        for (const call of answer.toolCalls) {
          if (controller.signal.aborted) { task.status = 'cancelled'; task.partial = ''; return }
          if (!selfReporting.has(call.name)) task.progress.push({ message: 'Running ' + call.name.replace(/_/g, ' ') + '...' })
          let args: Record<string, unknown> = {}
          let argsValid = false
          try {
            const parsed = JSON.parse(call.arguments || '{}') as unknown
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              args = parsed as Record<string, unknown>
              argsValid = true
            }
          } catch {
            argsValid = false
          }
          const childCtx = { ...ctx, cards: [], actions: [], sources: [], files: [], pendingDrafts: [] }
          let output = ''
          let attempt = 0
          const registeredTool = TOOLS.some((tool) => tool.function.name === call.name)
          if (!registeredTool) {
            output = `Tool rejected: ${call.name || 'unnamed tool'} is not registered by NOVA.`
          } else if (!argsValid) {
            output = `Tool rejected: ${call.name} supplied malformed or non-object arguments.`
          }
          const stepSequence = toolOutcomes.length + 1
          if (registeredTool && argsValid) {
            recordTaskStepReceipt({ taskId: id, sequence: stepSequence, tool: call.name, outcome: 'started', recordedAt: Date.now() })
            saveTaskCheckpoint({ id, createdAt: task.createdAt, updatedAt: Date.now(), progressCount: task.progress.length })
          }
          for (; registeredTool && argsValid;) {
            try { output = await runLocalTool(call.name, args, childCtx) }
            catch (error) {
              if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) { task.status = 'cancelled'; task.partial = ''; return }
              output = 'Tool failed: ' + (error instanceof Error ? error.message : 'unknown error')
            }
            if (!shouldRetryLocalTool(call.name, output, attempt)) break
            attempt += 1
            task.progress.push({ message: retryProgressMessage(call.name) })
            await new Promise<void>((resolve) => setTimeout(resolve, 250))
            if (controller.signal.aborted) { task.status = 'cancelled'; task.partial = ''; return }
          }
          const ok = !isLocalToolFailure(output)
          if (registeredTool && argsValid) {
            recordTaskStepReceipt({ taskId: id, sequence: stepSequence, tool: call.name, outcome: ok ? 'completed' : 'failed', recordedAt: Date.now() })
          }
          saveTaskCheckpoint({ id, createdAt: task.createdAt, updatedAt: Date.now(), progressCount: task.progress.length })
          toolRuns.push({ output, files: childCtx.files, cards: childCtx.cards, actions: childCtx.actions, sources: childCtx.sources, pendingDrafts: childCtx.pendingDrafts, ok })
          toolOutcomes.push({ name: call.name, ok, ...(ok ? {} : { detail: output }) })
        }

        for (const run of toolRuns) {
          for (const card of run.cards ?? []) ctx.cards.push(card)
          for (const action of run.actions ?? []) ctx.actions.push(action)
          for (const source of run.sources ?? []) ctx.sources.push(source)
          for (const file of run.files ?? []) ctx.files.push(file)
          for (const draft of run.pendingDrafts ?? []) ctx.pendingDrafts.push(draft)
        }

        for (let i = 0; i < answer.toolCalls.length; i += 1) {
          conversation.push({ role: 'tool', tool_call_id: answer.toolCalls[i].id, content: (toolRuns[i].output ?? '').slice(0, 8000) })
        }

        if (controller.signal.aborted) {
          task.status = 'cancelled'
          task.partial = ''
          return
        }
      }

      if (task.status === 'cancelled') return

      if (!reply) throw new Error('NOVA returned an empty reply.')

      const completion = assessLocalTaskCompletion({ reply, toolOutcomes, reachedToolRoundLimit })
      if (needsExecutionPlan && completion.status === 'completed') {
        completeExecutionPlanStep(task, 2)
        completeExecutionPlanStep(task, 3)
      } else if (needsExecutionPlan) {
        task.progress.push({ message: 'Execution is incomplete; verification did not pass.' })
      }
      const finalReply = completion.status === 'completed' ? reply : reply + '\n\nI have not completed the full task yet. ' + completion.reasons.join(' ') + ' I will not mark it as done.'
      task.status = completion.status
      task.partial = ''
      task.progress.push({ message: completion.status === 'completed' ? 'Task completed and checks passed.' : 'Task incomplete — see the report for what remains.' })
      task.result = {
        reply: finalReply,
        completion,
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
      clearTaskCheckpoint(id)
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
    result: task.status === 'completed' || task.status === 'incomplete' ? task.result : undefined,
    error: task.status === 'failed' ? task.error : undefined,
  }
}