import { createId } from './core/createId'
import { recordSentinelEvent } from './core/sentinel'
import { clearAttachmentDraft, loadAttachmentDraft, saveAttachmentDraft } from './core/attachmentDraftStore'
import { apiFetch } from './services/api'
import { getDeviceKeys, setDeviceKeys, clearDeviceKeys } from './core/deviceKeys'
import {
  type AgentAction,
  type AgentCard,
  type AgentDraft,
  type AgentFile,
  sendDraft,
  discardDraft,
  describeDraft,
  classifyAnswer,
  type Verdict,
} from './services/agentActions'
import { runPhoneAction } from './services/deviceActions'
import { issueLocalPhoneActionApproval } from './core/localPhoneActionApproval'
import { scheduleReminder as scheduleNativeReminder, cancelReminder as cancelNativeReminder } from './services/schedulerService'
import { isBiometricAvailable, isBiometricEnabled, biometricAuthenticate, setBiometricEnabled } from './services/biometricService'
import MessageExtras from './components/MessageExtras'
import AgentWorkflowMonitor from './components/AgentWorkflowMonitor'
import InterruptedTasksPanel from './components/InterruptedTasksPanel'
import PhoneActionHistoryPanel from './components/PhoneActionHistoryPanel'
import SentinelPanel from './components/SentinelPanel'
import CameraPanel from './components/CameraPanel'
import NovaRing, { type RingState } from './components/NovaRing'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { useEffect, useRef, useState } from 'react'
import { listenOnce, listenNativeLive } from './services/voiceService'
import { startReminderScheduler, loadReminders, scheduleReminderWithDelivery, cancelReminder as cancelLocalReminder, getNativeReminderId, type Reminder } from './services/reminderService'
import { listFollowUps, completeFollowUp, removeFollowUp, getFollowUpOverview, type FollowUp } from './services/followUpService'
import { captureSharedContext } from './services/sharedContext'
import {
  stopWakeWord,
} from './services/wakeWordService'
import { speakText } from './services/speechService'
import { speakWithFishAudio, stopFishAudio } from './services/fishAudioService'
import { createStreamingSpeaker, type StreamingSpeaker } from './services/streamingSpeech'
import { MAX_POLL_RETRIES, isRetryablePollStatus, pollRetryDelay } from './services/pollRetry'
import {
  checkPermission,
  requestDevicePermission,
  type PermissionName,
  type PermissionStatus,
} from './core/permissionManager'
import { createMemoryBackup, parseMemoryBackup } from './core/memoryBackup'
import {
  getMemories,
  saveMemory,
  updateMemory,
  deleteMemory,
  clearMemories,
  rankMemoriesForContext,
  updateMemorySettings,
  type MemoryItem,
} from './core/memoryManager'
import { rankMemoriesRelated } from './core/memorySearch'
import {
  getActivityLog,
  logActivity,
  clearActivityLog,
  type ActivityEvent,
} from './core/activityLogger'

async function imageFileToDataUrl(file: File): Promise<{ dataUrl: string; mime: string; size: number }> {
  const readOriginal = () => new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`Could not read ${file.name}. Try selecting it again.`))
    reader.onload = () => typeof reader.result === 'string'
      ? resolve(reader.result)
      : reject(new Error(`NOVA could not decode ${file.name}.`))
    reader.readAsDataURL(file)
  })

  // Prefer a bounded WebP rendition on supported devices; always keep the
  // original bytes when conversion is unavailable or would increase size.
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null
    try {
      bitmap = await createImageBitmap(file)
      const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (context) {
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const webp = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.82))
        if (webp && webp.type === 'image/webp' && webp.size > 0 && webp.size < file.size) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onerror = () => reject(new Error(`Could not encode ${file.name}.`))
            reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Image encoding failed.'))
            reader.readAsDataURL(webp)
          })
          return { dataUrl, mime: 'image/webp', size: webp.size }
        }
      }
    } catch {
      // Unsupported or malformed images fall back to the original file below.
    } finally {
      bitmap?.close()
    }
  }
  return { dataUrl: await readOriginal(), mime: file.type || 'application/octet-stream', size: file.size }
}

type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  cards?: AgentCard[]
  files?: AgentFile[]
  drafts?: AgentDraft[]
  actions?: AgentAction[]
  taskId?: string
}

const CHAT_KEY = 'nova-chat'
// The old client-side keyword search. Agent mode now lets NOVA decide when to search.
const LEGACY_PRESEARCH: boolean = false
// Poll fast while NOVA is streaming text so speech starts promptly; poll slowly
// while a tool round runs, where no new text can arrive.
const STREAMING_POLL_MS = 500
const TASK_POLL_MS = 1500
const permissionNames: PermissionName[] = [
  'microphone',
  'camera',
  'location',
  'notifications',
]

function cleanSpeechText(text: string): string {
  const hasMalayalam = /[\u0D00-\u0D7F]/.test(text)

  return text
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\rightarrow|\\to/g, ' leads to ')
    .replace(/\\times/g, ' times ')
    .replace(/\\div/g, ' divided by ')
    .replace(/\\approx/g, ' approximately ')
    .replace(/\\%/g, ' percent ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~#>|]/g, ' ')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[{}\[\]]/g, ' ')
    .replace(/\r?\n+/g, (_match, offset, source) => {
      if (!hasMalayalam) return ' '

      const before = source.slice(0, offset).trimEnd()
      const previous = before.slice(-1)

      return previous && !/[.!?।]$/.test(previous) ? '. ' : ' '
    })
    .replace(/\s+/g, ' ')
    .trim()
}

function loadMessages(): Message[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CHAT_KEY) || '[]')
    if (!Array.isArray(saved)) return []
    const messages = saved.filter((message: any) =>
      message &&
      typeof message.id === 'string' &&
      ['user', 'assistant'].includes(message.role) &&
      typeof message.content === 'string' &&
      message.content.length <= 4000
    ).slice(-30)

    // A persisted user turn with no assistant reply means the WebView likely
    // restarted while the request was running. Never auto-replay the request;
    // explain the interruption so the user can choose to send it again.
    if (messages.at(-1)?.role === 'user') {
      const interruptedMessage: Message = {
        id: `recovered-${messages.at(-1).id}`,
        role: 'assistant',
        content: 'NOVA restarted before completing this request. Please send it again.',
      }
      recordSentinelEvent('app-diagnostic', 'Chat recovery: previous assistant request was interrupted by an app restart')
      return [...messages, interruptedMessage].slice(-30)
    }
    return messages
  } catch {
    return []
  }
}

function persistMessages(messages: Message[]): void {
  try {
    const saved = messages.slice(-30).map(message => ({
      id: message.id,
      role: message.role,
      // Keep local recovery storage bounded. The visible in-memory message is
      // unchanged; only the durable transcript copy is capped.
      content: message.content.slice(0, 4000),
      cards: message.cards,
      files: message.files,
    }))
    localStorage.setItem(CHAT_KEY, JSON.stringify(saved))
  } catch {
    // A storage quota/private-mode failure must not interrupt the conversation.
    recordSentinelEvent('app-diagnostic', 'Chat history could not be saved to local storage')
  }
}

const formatMarkdown = (content: string) =>
  content.replace(/<br\s*\/?\s*>/gi, "  \n").replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => "\n$$\n" + math + "\n$$\n").replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => "$" + math + "$")

export default function App() {
    const requestId = useRef(0)
  const requestController = useRef<AbortController | null>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLElement | null>(null)
  const stageScrolledRef = useRef(false)
  const historyScrollTopRef = useRef(0)
  const [messages, setMessages] = useState<Message[]>(loadMessages)
  const [latestReply, setLatestReply] = useState<Message | null>(null)
  const [replyFading, setReplyFading] = useState(false)
  const replyHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const replyFadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [agentProgress, setAgentProgress] = useState('')
  const [agentProgressSteps, setAgentProgressSteps] = useState<string[]>([])
  const [liveReply, setLiveReply] = useState('')
  const [listening, setListening] = useState(false)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const wakeWordActive = false
  const [showFullHistory, setShowFullHistory] = useState(false)
  const [chatSearch, setChatSearch] = useState('')
  const [debouncedChatSearch, setDebouncedChatSearch] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedChatSearch(chatSearch), 250)
    return () => window.clearTimeout(timer)
  }, [chatSearch])
  const touchStartY = useRef(0)
  const startListeningRef = useRef<() => void>(() => {})

  const [voiceLanguage, setVoiceLanguage] = useState<'en-IN' | 'ml-IN'>(() =>
    localStorage.getItem('nova-voice-language') === 'ml-IN' ? 'ml-IN' : 'en-IN'
  )
  const [showActivity, setShowActivity] = useState(false)
  const [showMemory, setShowMemory] = useState(false)
  const [showReminders, setShowReminders] = useState(false)
  const [appLocked, setAppLocked] = useState(false)
  const [securityReady, setSecurityReady] = useState(false)
  const [biometricEnabledState, setBiometricEnabledState] = useState(false)
  const [reminderText, setReminderText] = useState('')
  const [reminderTime, setReminderTime] = useState('')
  const [reminders, setReminders] = useState<Reminder[]>(() => loadReminders())
  const [followUps, setFollowUps] = useState<FollowUp[]>(() => listFollowUps())
  const followUpOverview = getFollowUpOverview()
  const followUpPriorityById = new Map(followUpOverview.items.map(item => [item.id, item.priority]))
  const [reminderError, setReminderError] = useState('')
  const [reminderNotice, setReminderNotice] = useState('')
  const [reminderBusy, setReminderBusy] = useState(false)
  const [showPhoneActionHistory, setShowPhoneActionHistory] = useState(false)
  const [memories, setMemories] = useState<MemoryItem[]>(getMemories)
  const [memoryDraft, setMemoryDraft] = useState('')
  const [memoryDraftError, setMemoryDraftError] = useState('')
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null)
  const [editingMemoryContent, setEditingMemoryContent] = useState('')
  const [memoryEditError, setMemoryEditError] = useState('')
  const [memorySearch, setMemorySearch] = useState('')
  const [memoryImportPreview, setMemoryImportPreview] = useState<MemoryItem[] | null>(null)
  const [memoryImportMessage, setMemoryImportMessage] = useState('')
  const memoryImportInputRef = useRef<HTMLInputElement>(null)
  const [showMenu, setShowMenu] = useState(false)
  const [showQuickActions, setShowQuickActions] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showCamera, setShowCamera] = useState(false)
  const [draftStatus, setDraftStatus] = useState<Record<string, string>>({})
  const [inAppKeys, setInAppKeys] = useState({
    groq: '',
    nvidia: '',
    fish: '',
    tavily: '',
    voice: '',
  })
  const [inAppKeysMessage, setInAppKeysMessage] = useState('Loading encrypted phone storage…')
  const [fishTestBusy, setFishTestBusy] = useState(false)
  useEffect(() => {
    let active = true
    void getDeviceKeys().then(keys => {
      if (active) {
        setInAppKeys(keys)
        setInAppKeysMessage('Credentials loaded from encrypted Android storage.')
      }
    }).catch(() => {
      if (active) setInAppKeysMessage('Encrypted storage could not be opened. Existing credentials were not changed.')
    })
    return () => { active = false }
  }, [])

  const confirmingRef = useRef(false)
  const pendingConfirmationRef = useRef<
    | { kind: 'draft'; item: AgentDraft; handled: boolean }
    | { kind: 'action'; item: AgentAction; handled: boolean }
    | null
  >(null)
  const [actionStatus, setActionStatus] = useState<Record<string, string>>({})
  const [muted, setMuted] = useState(false)
  const mutedRef = useRef(false)
  const streamSpeakerRef = useRef<StreamingSpeaker | null>(null)
  const [tiny, setTiny] = useState(false)
  const [clearedId, setClearedId] = useState<string | null>(null)
  const [lastModel, setLastModel] = useState('')
  const [cameraDevices, setCameraDevices] = useState<{ id: string; label: string }[]>([])
  const [cameraId, setCameraId] = useState('')
  const [showAttachments, setShowAttachments] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [selectedImage, setSelectedImage] = useState<string | null>(null)
  const [selectedFiles, setSelectedFiles] = useState<Array<{ name: string; mime: string; size: number; text?: string; dataUrl?: string; truncated?: boolean }>>([])
  const attachmentDraftHydrated = useRef(false)
  useEffect(() => {
    let active = true
    void loadAttachmentDraft().then(draft => {
      if (!active) return
      if (draft) {
        setSelectedImage(current => current || draft.image)
        setSelectedFiles(current => current.length ? current : draft.files)
        recordSentinelEvent('app-diagnostic', 'Attachment recovery: saved local attachments restored after app restart')
      }
      attachmentDraftHydrated.current = true
    }).catch(() => {
      if (!active) return
      attachmentDraftHydrated.current = true
      recordSentinelEvent('app-diagnostic', 'Attachment recovery: saved local attachments could not be read')
    })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!attachmentDraftHydrated.current) return
    void saveAttachmentDraft(selectedImage, selectedFiles).catch(() => {
      recordSentinelEvent('app-diagnostic', 'Attachment recovery: local attachment draft could not be saved')
    })
  }, [selectedImage, selectedFiles])
  const [isReadingAttachments, setIsReadingAttachments] = useState(false)
  const [showPermissions, setShowPermissions] = useState(false)
  const [activities, setActivities] = useState<ActivityEvent[]>(getActivityLog)
  const [backendStatus, setBackendStatus] = useState<'checking' | 'online' | 'offline'>('checking')
  const [permissions, setPermissions] = useState<Record<PermissionName, PermissionStatus>>({
    microphone: 'prompt',
    camera: 'prompt',
    location: 'prompt',
    notifications: 'prompt',
  })

  function dismissReply() {
    if (replyHideTimer.current) clearTimeout(replyHideTimer.current)
    replyHideTimer.current = null

    if (replyFadeTimer.current) clearTimeout(replyFadeTimer.current)
    setReplyFading(true)

    replyFadeTimer.current = setTimeout(() => {
      setLatestReply(null)
      setReplyFading(false)
      replyFadeTimer.current = null
    }, 350)
  }

  function showReply(message: Message) {
    if (replyHideTimer.current) clearTimeout(replyHideTimer.current)
    if (replyFadeTimer.current) clearTimeout(replyFadeTimer.current)
    setLatestReply(message)
    setReplyFading(false)
  }

  function scheduleReplyExpiry() {
    if (replyHideTimer.current) clearTimeout(replyHideTimer.current)
    replyHideTimer.current = setTimeout(dismissReply, 7000)
  }

  useEffect(() => {
    return () => {
      if (replyHideTimer.current) clearTimeout(replyHideTimer.current)
      if (replyFadeTimer.current) clearTimeout(replyFadeTimer.current)
    }
  }, [])

  useEffect(() => {
    void startReminderScheduler().then(() => setReminders(loadReminders()))
    const shared = captureSharedContext()
    if (shared) setInput((current) => current || shared)
  }, [])

  useEffect(() => {
    if (showReminders) {
      setReminders(loadReminders())
      setFollowUps(listFollowUps())
    }
  }, [showReminders])

  useEffect(() => {
    const handleVisibility = () => {
      const visible = document.visibilityState === 'visible'
      // Re-lock whenever the WebView leaves the foreground; the existing lock gate
      // will require native biometric/device-credential authentication on return.
      if (!visible && biometricEnabledState) {
        recordSentinelEvent('app-diagnostic', 'Security gate: app locked after leaving foreground')
        setAppLocked(true)
      }
      if (visible) {
        window.dispatchEvent(new Event('online'))
        // Android may deliver a reminder while NOVA is backgrounded. Reconcile
        // native alarm state whenever the user returns so the inbox never keeps
        // showing stale "scheduled" or "blocked" delivery information.
        void startReminderScheduler().then(() => {
          setReminders(loadReminders())
          setFollowUps(listFollowUps())
        })
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [biometricEnabledState])

  useEffect(() => {
    let active = true

    const checkBackend = async () => {
      if (!navigator.onLine) {
        if (active) setBackendStatus('offline')
        return
      }

      try {
        const response = await apiFetch('/api/status', {
          method: 'GET',
          cache: 'no-store',
        }, 10000)

        if (!response.ok) throw new Error('Backend unavailable')

        const data = await response.json()
        if (!data.online) throw new Error('Backend offline')

        if (active) setBackendStatus('online')
      } catch {
        if (active) setBackendStatus('offline')
      }
    }

    const handleOnline = () => { void checkBackend() }
    const handleOffline = () => setBackendStatus('offline')

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    void checkBackend()
    const timer = setInterval(checkBackend, 30000)

    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  // Wake-word listening is intentionally disabled: it continuously uses the microphone and CPU.
  // NOVA remains tap-to-talk; no background microphone service starts automatically.

  useEffect(() => {
    localStorage.setItem('nova-voice-language', voiceLanguage)
  }, [voiceLanguage])

  const [securityCheckError, setSecurityCheckError] = useState('')

  const verifySecuritySettings = async () => {
    recordSentinelEvent('app-diagnostic', 'Security gate: checking device lock setting')
    setSecurityReady(false)
    setSecurityCheckError('')
    try {
      const enabled = await isBiometricEnabled()
      setBiometricEnabledState(enabled)
      setAppLocked(enabled)
      setSecurityReady(true)
      recordSentinelEvent('app-diagnostic', `Security gate: settings verified; biometric lock ${enabled ? 'enabled' : 'disabled'}`)
    } catch {
      // Fail closed: never interpret a failed native settings read as "lock disabled".
      setAppLocked(true)
      setSecurityCheckError('NOVA could not verify its lock setting. Retry the check before continuing.')
      setSecurityReady(true)
      recordSentinelEvent('app-diagnostic', 'Security gate: native lock-setting check failed')
    }
  }

  useEffect(() => {
    let active = true
    recordSentinelEvent('app-diagnostic', 'Security gate: startup lock-setting check started')
    void isBiometricEnabled().then(enabled => {
      if (!active) return
      setBiometricEnabledState(enabled)
      if (enabled) setAppLocked(true)
      setSecurityReady(true)
      recordSentinelEvent('app-diagnostic', `Security gate: startup settings verified; biometric lock ${enabled ? 'enabled' : 'disabled'}`)
    }).catch(() => {
      if (!active) return
      setAppLocked(true)
      setSecurityCheckError('NOVA could not verify its lock setting. Retry the check before continuing.')
      setSecurityReady(true)
      recordSentinelEvent('app-diagnostic', 'Security gate: startup native lock-setting check failed')
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!appLocked || securityCheckError) return
    void biometricAuthenticate('NOVA', 'Unlock NOVA').then(ok => {
      if (ok) setAppLocked(false)
    })
  }, [appLocked, securityCheckError])

  useEffect(() => {
    if (!showFullHistory) return
    const stage = stageRef.current
    if (!stage) return
    const frame = window.requestAnimationFrame(() => {
      stage.scrollTop = historyScrollTopRef.current
    })
    return () => window.cancelAnimationFrame(frame)
  }, [showFullHistory])

  useEffect(() => {
    persistMessages(messages)
    const container = messagesContainerRef.current
    if (container) container.scrollTop = container.scrollHeight
    const stage = stageRef.current
    if (stage) stage.scrollTo({ top: stage.scrollHeight, behavior: 'smooth' })
  }, [messages])

  const refreshPermissions = async () => {
    const items = await Promise.all(permissionNames.map(async (name) => [name, await checkPermission(name)] as const))
    setPermissions((current) => {
      const next = { ...current }
      items.forEach(([name, status]) => { next[name] = status })
      return next
    })
  }

  useEffect(() => {
    void refreshPermissions()
    const handleResume = () => {
      if (document.visibilityState === 'visible') void refreshPermissions()
    }
    document.addEventListener('visibilitychange', handleResume)
    window.addEventListener('focus', handleResume)
    return () => {
      document.removeEventListener('visibilitychange', handleResume)
      window.removeEventListener('focus', handleResume)
    }
  }, [])

  function handleFileSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length) return

    const MAX_FILE_BYTES = 5 * 1024 * 1024
    const MAX_BATCH_BYTES = 5 * 1024 * 1024
    const oversized = files.find(file => file.size > MAX_FILE_BYTES)
    if (oversized) {
      alert(`${oversized.name} is larger than NOVA's 5 MB per-file limit. Choose a smaller file.`)
      return
    }
    if (files.reduce((total, file) => total + file.size, 0) > MAX_BATCH_BYTES) {
      alert('The selected files exceed NOVA\'s 5 MB total attachment limit. Attach fewer or smaller files.')
      return
    }

    const imageFiles = files.filter(file => file.type.startsWith('image/'))
    if (imageFiles.some(file => file.size > 5 * 1024 * 1024)) {
      alert('Each image must be smaller than 5 MB.')
      return
    }

    const readFile = (file: File, asText: boolean) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(new Error(`Could not read ${file.name}. Try selecting it again.`))
      reader.onabort = () => reject(new Error(`Reading ${file.name} was cancelled.`))
      reader.onload = () => typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error(`NOVA could not decode ${file.name}.`))
      if (asText) reader.readAsText(file)
      else reader.readAsDataURL(file)
    })

    setIsReadingAttachments(true)
    void (async () => {
      try {
        const [firstImage, ...extraImages] = imageFiles
        const otherFiles = [...extraImages, ...files.filter(file => !file.type.startsWith('image/'))]
        const [imageData, attachments] = await Promise.all([
          firstImage ? imageFileToDataUrl(firstImage) : Promise.resolve(null),
          Promise.all(otherFiles.map(async file => {
            const textLike = file.type.startsWith('text/') || /\.(txt|md|markdown|csv|tsv|json|jsonl|log|xml|ya?ml|html?|css|js|jsx|ts|tsx|py|java|kt|c|h|cpp|sh|sql|ini|conf|srt|vtt)$/i.test(file.name)
            if (textLike) {
              const fullText = await readFile(file, true)
              const maxChars = 40000
              return {
                name: file.name,
                mime: file.type || 'text/plain',
                size: file.size,
                text: fullText.slice(0, maxChars),
                ...(fullText.length > maxChars ? { truncated: true } : {}),
              }
            }
            const image = file.type.startsWith('image/')
              ? await imageFileToDataUrl(file)
              : null
            return {
              name: file.name,
              mime: image?.mime || file.type || 'application/octet-stream',
              size: image?.size ?? file.size,
              dataUrl: image?.dataUrl ?? await readFile(file, false),
            }
          })),
        ])
        if (imageData) setSelectedImage(imageData.dataUrl)
        if (attachments.length) setSelectedFiles(current => [...current, ...attachments])
        setShowAttachments(false)
      } catch (error) {
        alert(error instanceof Error ? error.message : 'One or more files could not be read. Try selecting them again.')
      } finally {
        setIsReadingAttachments(false)
      }
    })()
  }
  function refreshActivity() {
    setActivities(getActivityLog())
  }

  function refreshMemories() {
    setMemories(getMemories())
  }

  function exportMemoryBackup() {
    try {
      const backup = createMemoryBackup(getMemories())
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'nova-memory-backup.json'
      link.click()
      URL.revokeObjectURL(url)
      setMemoryImportMessage('Backup exported. Store this readable, unencrypted JSON file securely.')
    } catch {
      setMemoryImportMessage('Could not create the memory backup.')
    }
  }

  async function previewMemoryBackup(file?: File) {
    if (!file) return
    try {
      setMemoryImportPreview(parseMemoryBackup(await file.text()))
      setMemoryImportMessage('Backup validated. Review the preview before importing.')
    } catch (error) {
      setMemoryImportPreview(null)
      setMemoryImportMessage(error instanceof Error ? error.message : 'Backup could not be read.')
    }
  }

  function confirmMemoryImport() {
    if (!memoryImportPreview) return
    let imported = 0
    for (const item of memoryImportPreview) {
      const current = getMemories()
      if (current.length >= 500) break
      const before = current.length
      try {
        const saved = saveMemory(item.content)
        if (getMemories().length > before) {
          imported += 1
          updateMemorySettings(saved.id, {
            pinned: item.pinned,
            importance: item.importance,
            expiresAt: item.expiresAt !== null && item.expiresAt <= Date.now() ? null : item.expiresAt,
          })
        }
      } catch { /* Skip invalid item; preserve existing memories. */ }
    }
    setMemoryImportPreview(null)
    setMemoryImportMessage('Imported ' + imported + ' new memories. Existing duplicates were left unchanged.')
    refreshMemories()
  }

  function needsWeather(text: string): boolean {
    const value = text.toLowerCase()

    return (
      /\b(weather|forecast|temperature|humidity|rainfall|will it rain|is it going to rain|rain tomorrow|rain today|weather tomorrow|weather today)\b/i.test(value) ||
      /കാലാവസ്ഥ|താപനില|മഴ പെയ്യുമോ|മഴ ഉണ്ടോ|മഴ വരുമോ|ഇന്ന് മഴ|നാളെ മഴ|ഇന്നത്തെ കാലാവസ്ഥ|നാളത്തെ കാലാവസ്ഥ/i.test(value) ||
      /\b(mazha peyyumo|mazha undo|mazha varumo|nale mazha|innu mazha|innathe weather|nale weather|weather engane und)\b/i.test(value)
    )
  }

  function getWeatherLocation(text: string): string {
    const cleaned = text.trim().replace(/[?.!,]+$/g, '')

    const patterns = [
      /\b(?:weather|forecast|temperature|rainfall)\s+(?:in|for|at|near)\s+(.+?)(?=\s+(?:today|tomorrow|now|currently|please)\b|$)/i,
      /\b(?:in|for|at|near)\s+(.+?)(?=\s+(?:weather|forecast|temperature|rainfall|today|tomorrow|now|please)\b|$)/i,
      /\b(?:weather|forecast)\s+([a-z][a-z\s-]{1,50})$/i,
      /\b([a-z][a-z\s-]{1,50}?)\s+(?:weather|forecast)$/i,
      /\b([a-z][a-z\s-]{1,50}?)\s+(?:il|ile)\s+(?:mazha|weather|forecast)\b/i
    ]

    for (const pattern of patterns) {
      const match = cleaned.match(pattern)
      const location = match?.[1]?.trim()

      if (
        location &&
        !/^(today|tomorrow|now|currently|please|weather|forecast|temperature)$/i.test(location)
      ) {
        return location
      }
    }

    return ''
  }

  function needsWebSearch(text: string): boolean {
    const value = text.toLowerCase()
    return /\\b(search|google|look up|find online|browse|internet|real[- ]time|latest|current)\\b/i.test(value) ||
      /\\b(search cheyy|google cheyy|online nokk|internetil nokk)\\w*/i.test(value)
  }

  async function sendMessage(text = input, imageOverride?: string) {
    const content = text.trim()
    const pending = pendingConfirmationRef.current
    if (pending && content) {
      const verdict = classifyAnswer(content)
      if (verdict === 'yes' || verdict === 'no') {
        pending.handled = true
        pendingConfirmationRef.current = null
        const result = pending.kind === 'draft'
          ? await resolveDraft(pending.item, verdict === 'yes' ? 'send' : 'cancel')
          : await resolveAction(pending.item, verdict === 'yes' ? 'run' : 'cancel')
        const userMessage: Message = { id: createId(), role: 'user', content }
        const assistantMessage: Message = { id: createId(), role: 'assistant', content: result }
        const nextMessages = [...messages, userMessage, assistantMessage].slice(-30)
        persistMessages(nextMessages)
        setMessages(nextMessages)
        setInput('')
        showReply(assistantMessage)
        await speakNow(result)
        return
      }
    }
    const imageToSend = imageOverride ?? selectedImage
    const filesToSend = selectedFiles
    if (!content && !imageToSend && !filesToSend.length) return
    dismissReply()
    void stopWakeWord()
    requestController.current?.abort()
    const currentRequest = ++requestId.current
    const controller = new AbortController()
    requestController.current = controller
    stopFishAudio()
window.speechSynthesis?.cancel?.()

    // Speech follows the stream: reveal voice-first text only after audio starts.
    recordSentinelEvent('app-diagnostic', 'Assistant task: request started')
    streamSpeakerRef.current?.stop()
    let latestPartialText = ''
    const streamSpeaker = createStreamingSpeaker({
      clean: cleanSpeechText,
      isMuted: () => mutedRef.current,
      language: voiceLanguage,
      onSpeechStart: () => {
        if (currentRequest !== requestId.current) return
        recordSentinelEvent('app-diagnostic', 'Assistant task: voice playback started')
        setSpeaking(true)
        setLiveReply(latestPartialText)
      },
    })
    streamSpeakerRef.current = streamSpeaker

    const fileBlock = filesToSend.length
      ? filesToSend.map(f => f.text
          ? `\n\nAttached file: ${f.name}${f.truncated ? ' (first 40,000 characters only; content is truncated)' : ''}\n\`\`\`\n${f.text}\n\`\`\``
          : `\n\nAttached file: ${f.name} (${f.mime || 'unknown type'}, ${Math.max(1, Math.round(f.size / 1024))} KB). Its binary data is included with this request and is available to the process_attachment tool. Do not ask the user to attach it again.`
        ).join('')
      : ''
    const outgoing = `${content}${fileBlock}`.trim()
    const attachmentsForAgent = filesToSend.length
      ? filesToSend.map(f => ({
          name: f.name,
          mime: f.mime,
          size: f.size,
          ...(f.text ? { text: f.text } : {}),
          ...(f.truncated ? { truncated: true } : {}),
          ...(f.dataUrl ? { dataUrl: f.dataUrl } : {}),
        }))
      : undefined
    const imageAttachmentForAgent = imageToSend
      ? {
          name: `attached-image.${(imageToSend.match(/^data:image\/([a-z0-9+.-]+)/i)?.[1] || 'jpeg').replace('jpeg', 'jpg')}`,
          mime: imageToSend.match(/^data:(image\/[a-z0-9+.-]+)/i)?.[1] || 'image/jpeg',
          dataUrl: imageToSend,
        }
      : undefined
    // Keep every selected file, including an image plus another attachment.
    const allAttachmentsForAgent = [
      ...(imageAttachmentForAgent ? [imageAttachmentForAgent] : []),
      ...(attachmentsForAgent || []),
    ]
    const attachmentForAgent = allAttachmentsForAgent.length === 1 ? allAttachmentsForAgent[0] : undefined

    const userMessage: Message = {
      id: createId(),
      role: 'user',
      content: outgoing || 'Please describe this image.',
    }
    const nextMessages = [...messages, userMessage].slice(-30)
    // Persist the user's turn before starting network/agent work. If Android
    // kills the WebView now, the submitted prompt remains in chat history.
    persistMessages(nextMessages)
    setMessages(nextMessages)
    setInput('')
    // Keep attachments in the composer until the task succeeds. If the provider
    // or network fails, the user can retry without selecting the files again.
    setLiveReply('')
    setAgentProgressSteps([])
    setBusy(true)
    recordSentinelEvent('app-diagnostic', 'Assistant task: waiting for response')
    logActivity('Message sent', content.slice(0, 80))
    refreshActivity()

    try {
      let webResults: any[] = []
      let webSearchStatus = "not_requested"

      if (LEGACY_PRESEARCH && needsWeather(content)) {
        const location = getWeatherLocation(content)
        if (!location) {
          webSearchStatus = "location_required"
        } else {
          try {
            const weatherResponse = await apiFetch('/api/weather', {
              signal: controller.signal,
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ location }),
            })
            if (weatherResponse.ok) {
              const weatherData = await weatherResponse.json()
              webResults.push({
                title: `Live weather for ${weatherData.location.name} - Open-Meteo`,
                url: 'https://open-meteo.com/',
                content: JSON.stringify(weatherData),
              })
              webSearchStatus = "available"
            } else {
              webSearchStatus = weatherResponse.status === 503
                ? "not_configured" : "unavailable"
            }
          } catch (error) {
            if (controller.signal.aborted) throw error
            webSearchStatus = "unavailable"
          }
        }
      } else if (LEGACY_PRESEARCH && needsWebSearch(content)) {
        try {
          const searchResponse = await apiFetch('/api/search', {
            signal: controller.signal,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: content }),
          })
          if (searchResponse.ok) {
            const searchData = await searchResponse.json()
            if (Array.isArray(searchData.results)) webResults = searchData.results
            webSearchStatus = webResults.length ? "available" : "no_results"
          } else {
            webSearchStatus = searchResponse.status === 503
              ? "not_configured" : "unavailable"
          }
        } catch (error) {
          if (controller.signal.aborted) throw error
          webSearchStatus = "unavailable"
        }
      }

      setAgentProgress('NOVA is starting your task...')

      const startResponse = await apiFetch('/api/agent', {
        signal: controller.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memories: rankMemoriesForContext(
            getMemories(),
            nextMessages[nextMessages.length - 1]?.content || '',
            8
          ).map(memory => memory.content),
          webResults,
          webSearchStatus,
          ...(attachmentForAgent ? { attachment: attachmentForAgent } : {}),
          ...(allAttachmentsForAgent.length > 1 ? { attachments: allAttachmentsForAgent } : {}),
          messages: nextMessages.map(({ role, content: messageContent }, index) => ({
            role,
            content: imageToSend && index === nextMessages.length - 1
              ? [
                  { type: 'text', text: messageContent },
                  { type: 'image_url', image_url: { url: imageToSend } },
                ]
              : messageContent,
          })),
        }),
      }, 20000)

      const startPayload = await startResponse.json()
      if (!startResponse.ok) {
        if (startResponse.status === 503) setShowSettings(true)
        throw new Error(startPayload.error || 'NOVA could not start the task.')
      }

      if (typeof startPayload.taskId !== 'string') {
        throw new Error('NOVA did not return a task ID.')
      }

      const taskId = startPayload.taskId
      const requestCancellation = () => {
        void apiFetch(
          `/api/agent/tasks/${encodeURIComponent(taskId)}/cancel`,
          { method: 'POST' },
          10000
        ).catch(() => {
          // The server may already have completed the task or the connection may be offline.
        })
      }
      controller.signal.addEventListener('abort', requestCancellation, { once: true })
      if (controller.signal.aborted) requestCancellation()

      const deadline = Date.now() + 60 * 60 * 1000
      let data: any = null
      // Start fast to catch the first tokens, then follow what the task reports.
      let pollDelay = STREAMING_POLL_MS
      let pollFailures = 0
      // A dropped connection must never end a task that is still running on the
      // server: wait and ask again, so the answer is not lost.
      const retryPoll = () => {
        if (controller.signal.aborted) return false
        pollFailures += 1
        if (pollFailures > MAX_POLL_RETRIES) return false
        const delay = pollRetryDelay(pollFailures)
        setAgentProgress(`Connection to NOVA lost. Retrying in ${Math.round(delay / 1000)}s...`)
        pollDelay = delay
        return true
      }

      while (!data) {
        if (controller.signal.aborted) {
          throw new DOMException('Request cancelled', 'AbortError')
        }

        if (Date.now() > deadline) {
          // Stop the in-app task too; otherwise it could keep using provider
          // tokens after the UI has already given up waiting.
          requestCancellation()
          throw new Error('This task took too long. Please try again.')
        }

        // Interruptible wait: cancelling must not sit through a retry backoff.
        await new Promise<void>(resolve => {
          const done = () => {
            clearTimeout(timer)
            controller.signal.removeEventListener('abort', done)
            resolve()
          }
          const timer = setTimeout(done, pollDelay)
          controller.signal.addEventListener('abort', done, { once: true })
        })

        let statusResponse: Response
        let statusPayload: any

        try {
          statusResponse = await apiFetch(
            `/api/agent/tasks/${encodeURIComponent(taskId)}`,
            { signal: controller.signal },
            20000
          )
          statusPayload = await statusResponse.json()
        } catch (error) {
          if (retryPoll()) continue
          requestCancellation()
          throw error
        }

        if (!statusResponse.ok) {
          if (isRetryablePollStatus(statusResponse.status) && retryPoll()) continue
          // A permanent polling error must not leave the background task running.
          requestCancellation()
          throw new Error(statusPayload.error || 'Could not retrieve task progress.')
        }

        pollFailures = 0

        const progress = Array.isArray(statusPayload.progress)
          ? statusPayload.progress
          : []

        const latestProgress = progress[progress.length - 1]

        if (typeof latestProgress?.message === 'string') {
          setAgentProgress(latestProgress.message)
        }

        const stepMessages = progress
          .map((entry: any) => (typeof entry?.message === 'string' ? entry.message : ''))
          .filter(Boolean)
        const deduped = stepMessages.filter((message: string, index: number) => index === 0 || message !== stepMessages[index - 1])
        setAgentProgressSteps(deduped)

        const partialText = typeof statusPayload.partial === 'string' ? statusPayload.partial : ''
        pollDelay = partialText.trim() ? STREAMING_POLL_MS : TASK_POLL_MS

        if (partialText.trim()) {
          latestPartialText = partialText
          streamSpeaker.update(partialText)
          if (mutedRef.current) setLiveReply(partialText)
        } else if (statusPayload.status === 'running') {
          // A tool round starts a fresh answer: never leave the old text on screen.
          // A finished task also has no partial, but keeping the stream intact
          // lets finish() recognise the text it has already spoken.
          setLiveReply('')
          streamSpeaker.update('')
        }

        if (statusPayload.status === 'failed') {
          throw new Error(statusPayload.error || 'NOVA could not complete the task.')
        }
        if (statusPayload.status === 'cancelled') {
          throw new DOMException('NOVA task cancelled', 'AbortError')
        }

        if (statusPayload.status === 'completed') {
          data = statusPayload.result
          if (!data || typeof data.reply !== 'string') {
            throw new Error('NOVA returned an invalid task result.')
          }
        }

        if (statusPayload.status === 'incomplete') {
          data = statusPayload.result
          if (!data || typeof data.reply !== 'string') {
            throw new Error('NOVA returned an invalid incomplete-task report.')
          }
        }
      }

      if (currentRequest !== requestId.current) return
      if (typeof data.reply !== 'string') {
        throw new Error(data.error || 'NOVA could not reply.')
      }

      // The request is complete: only now release the selected attachment data.
      setSelectedImage(null)
      setSelectedFiles([])
      void clearAttachmentDraft().catch(() => {
        recordSentinelEvent('app-diagnostic', 'Attachment recovery: completed attachment draft could not be cleared')
      })
      setLastModel(typeof data.model === 'string' ? data.model : '')

      const assistantMessage: Message = {
        id: createId(),
        role: 'assistant',
        content: data.reply,
        cards: Array.isArray(data.cards) && data.cards.length ? data.cards : undefined,
        files: Array.isArray(data.files) && data.files.length ? data.files : undefined,
        drafts: Array.isArray(data.drafts) && data.drafts.length ? data.drafts : undefined,
        actions: Array.isArray(data.actions) && data.actions.length ? data.actions : undefined,
        taskId,
      }
      recordSentinelEvent('app-diagnostic', 'Assistant task: response received')
      setMessages((current) => [...current, assistantMessage].slice(-40))
      showReply(assistantMessage)
      setBusy(false)
            logActivity(
        'NOVA replied',
        `Model: ${data.model || 'Unknown'} | ${data.reply.slice(0, 80)}`
      )
      refreshActivity()

      

      try {
        if (mutedRef.current) {
          streamSpeaker.stop()
        } else {
          // Reads only what has not been heard yet, so a streamed answer is never
          // repeated and a short reply is still read once.
          recordSentinelEvent('app-diagnostic', 'Assistant task: final voice playback requested')
          setSpeaking(true)
          await streamSpeaker.finish(data.reply)
          recordSentinelEvent('app-diagnostic', 'Assistant task: final voice playback finished')
        }
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          console.warn('Voice output unavailable:', error)
        }
      } finally {
        if (currentRequest === requestId.current) {
          setSpeaking(false)
          scheduleReplyExpiry()
        }
      }

      // A clear user send command is authorization for that exact message.
      // Start its available send/handoff path immediately; draft-only requests
      // continue to use the review flow.
      if (currentRequest === requestId.current && assistantMessage.drafts?.length) {
        const directSends = assistantMessage.drafts.filter(draft => draft.sendNow)
        const reviewDrafts = assistantMessage.drafts.filter(draft => !draft.sendNow)
        for (const draft of directSends) {
          const result = await resolveDraft(draft, 'send')
          logActivity('Message handoff', `${draft.kind} to ${draft.to}: ${result}`)
          refreshActivity()
          await speakNow(result)
        }
        if (reviewDrafts.length) await confirmDraftsByVoice(reviewDrafts)
      }

      // Phone actions the user asked for run at once; the rest wait for a yes.
      if (currentRequest === requestId.current && assistantMessage.actions?.length) {
        const direct = assistantMessage.actions.filter(action => action.runNow)
        const ask = assistantMessage.actions.filter(action => !action.runNow)
        for (const action of direct) {
          const spoken = await resolveAction(action, 'run')
          logActivity('Phone action', action.summary)
          refreshActivity()
          await speakNow(spoken)
        }
        if (ask.length) await confirmActionsByVoice(ask)
      }
    } catch (error) {
      if (controller.signal.aborted || currentRequest !== requestId.current) return

      recordSentinelEvent('app-diagnostic', 'Assistant task: request failed')
      const message = error instanceof Error ? error.message : 'Something went wrong.'
      const errorReply: Message = {
        id: createId(),
        role: 'assistant',
        content: `Sorry, ${message}`,
      }
      setMessages((current) => [...current, errorReply])
      showReply(errorReply)
      scheduleReplyExpiry()
    } finally {
  streamSpeaker.stop()
  if (currentRequest === requestId.current) {
    recordSentinelEvent('app-diagnostic', 'Assistant task: request lifecycle ended')
    setBusy(false)
    setAgentProgress('')
    setLiveReply('')
    requestController.current = null
  }
}
  }

  async function resolveDraft(draft: AgentDraft, action: 'send' | 'cancel'): Promise<string> {
    if (action === 'cancel') {
      await discardDraft(draft.id)
      setDraftStatus(current => ({ ...current, [draft.id]: 'Cancelled. Nothing was sent.' }))
      return 'Okay. I will not send it.'
    }
    const result = await sendDraft(draft)
    setDraftStatus(current => ({ ...current, [draft.id]: result.text }))
    return result.spoken
  }

  async function speakNow(text: string) {
    if (mutedRef.current) return
    setSpeaking(true)
    try {
      await speakWithFishAudio(cleanSpeechText(text))
    } catch {
      try {
        await speakText(cleanSpeechText(text))
      } catch {
        /* voice output unavailable */
      }
    } finally {
      setSpeaking(false)
    }
  }

  // Reads the draft aloud, asks "Shall I send it?" and acts only on a clear yes.
  // Silence, noise or anything unclear never sends. The yes/no rules live in classifyAnswer.
  async function confirmDraftsByVoice(drafts: AgentDraft[]) {
    if (confirmingRef.current || mutedRef.current) return
    confirmingRef.current = true
    try {
      for (const draft of drafts) {
        const pending = { kind: 'draft' as const, item: draft, handled: false }
        pendingConfirmationRef.current = pending
        await speakNow(describeDraft(draft))
        for (let attempt = 0; attempt < 3; attempt++) {
          let heard = ''
          try {
            setListening(true)
            heard = await listenOnce(voiceLanguage)
          } catch {
            heard = ''
          } finally {
            setListening(false)
          }
          if (pending.handled || pendingConfirmationRef.current !== pending) break
          const verdict = classifyAnswer(heard)
          if (verdict === 'yes') {
            pendingConfirmationRef.current = null
            await speakNow(await resolveDraft(draft, 'send'))
            break
          }
          if (verdict === 'no') {
            pendingConfirmationRef.current = null
            await speakNow(await resolveDraft(draft, 'cancel'))
            break
          }
          if (verdict === 'edit') {
            pendingConfirmationRef.current = null
            await resolveDraft(draft, 'cancel')
            confirmingRef.current = false
            void sendMessage(
              `Revise this draft (${draft.kind} to ${draft.to}, subject "${draft.subject}", body "${draft.body}"). The user said: ${heard}`
            )
            return
          }
          await speakNow(
            attempt < 2
              ? 'Sorry. Please say yes to send it, or no to cancel.'
              : 'I did not hear a clear answer, so I have not sent it. The draft is still on screen.'
          )
        }
      }
    } finally {
      confirmingRef.current = false
    }
  }

  async function resolveAction(action: AgentAction, mode: 'run' | 'cancel'): Promise<string> {
    if (mode === 'cancel') {
      setActionStatus(current => ({ ...current, [action.id]: 'Cancelled.' }))
      return 'Okay. I will not do it.'
    }
    // Create a short-lived exact-action capability for the local API. Routine actions reach
    // this path automatically; the call path reaches it only after explicit confirmation.
    const approvedAction = { ...action, approvalToken: issueLocalPhoneActionApproval({ id: action.id, kind: action.kind, params: action.params }) }
    const result = await runPhoneAction(approvedAction)
    setActionStatus(current => ({ ...current, [action.id]: result.text }))
    return result.spoken
  }

  async function askVoiceVerdict(prompt: string): Promise<{ verdict: Verdict; heard: string }> {
    await speakNow(prompt)
    for (let attempt = 0; attempt < 3; attempt++) {
      let heard = ''
      try {
        setListening(true)
        heard = await listenOnce(voiceLanguage)
      } catch {
        heard = ''
      } finally {
        setListening(false)
      }
      const verdict = classifyAnswer(heard)
      if (verdict === 'yes' || verdict === 'no' || verdict === 'edit') return { verdict, heard }
      await speakNow(
        attempt < 2
          ? 'Sorry. Please say yes or no.'
          : 'I did not hear a clear answer, so I have not done it. It is still on screen.'
      )
    }
    return { verdict: 'unclear', heard: '' }
  }

  async function confirmActionsByVoice(actions: AgentAction[]) {
    if (confirmingRef.current || mutedRef.current) return
    confirmingRef.current = true
    try {
      for (const action of actions) {
        const pending = { kind: 'action' as const, item: action, handled: false }
        pendingConfirmationRef.current = pending
        const { verdict, heard } = await askVoiceVerdict(`${action.summary}. Shall I do it?`)
        if (pending.handled || pendingConfirmationRef.current !== pending) continue
        if (verdict === 'yes') {
          pendingConfirmationRef.current = null
          await speakNow(await resolveAction(action, 'run'))
        } else if (verdict === 'no') {
          pendingConfirmationRef.current = null
          await speakNow(await resolveAction(action, 'cancel'))
        } else if (verdict === 'edit') {
          pendingConfirmationRef.current = null
          await resolveAction(action, 'cancel')
          confirmingRef.current = false
          void sendMessage(`Change this proposed action (${action.summary}). The user said: ${heard}`)
          return
        }
      }
    } finally {
      confirmingRef.current = false
    }
  }



  function toggleMute() {
    const next = !mutedRef.current
    mutedRef.current = next
    setMuted(next)
    if (!next) return

    // Muting silences NOVA at once, including speech that is already playing.
    streamSpeakerRef.current?.stop()
    stopFishAudio()
    window.speechSynthesis?.cancel?.()
    setSpeaking(false)
  }

  function clearView() {
    dismissReply()
    setShowFullHistory(false)
    const latest = [...messages].reverse().find(m => m.role === 'assistant')
    if (latest) setClearedId(latest.id)
  }

  async function refreshCameras() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      setCameraDevices(
        devices
          .filter(device => device.kind === 'videoinput' && device.deviceId)
          .map((device, index) => ({ id: device.deviceId, label: device.label || `Camera ${index + 1}` }))
      )
    } catch {
      setCameraDevices([])
    }
  }

  useEffect(() => {
    void refreshCameras()
  }, [])

  function handleCameraCapture(dataUrl: string) {
    setShowCamera(false)
    void sendMessage('What am I looking at? Identify it, then research it.', dataUrl)
  }

  const gestureHandlers = {
    onSwipe: (direction: 'left' | 'right') => setShowFullHistory(direction === 'left'),
    onFist: () => clearView(),
    onOpenPalm: () => startListeningRef.current(),
  }

  async function startListening() {
    if (listening || busy || confirmingRef.current) return
    // Barge-in: stop any ongoing speech when the user starts talking.
    streamSpeakerRef.current?.stop()
    stopFishAudio()
    window.speechSynthesis?.cancel?.()
    setSpeaking(false)
    await stopWakeWord().catch(() => {})
    setListening(true)
    setLiveTranscript('')
    dismissReply()
    try {
      let spoken: string

    try {
      spoken = await listenNativeLive(voiceLanguage, setLiveTranscript)
    } catch {
      spoken = await listenOnce(voiceLanguage)
    }
      setListening(false)
      setPermissions((current) => ({ ...current, microphone: 'granted' }))
      logActivity('Voice input', 'Speech recognised')
      refreshActivity()
      setInput(spoken)
      await sendMessage(spoken)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Voice input failed.'
      const voiceError: Message = {
        id: createId(),
        role: 'assistant',
        content: message,
      }
      setMessages((current) => [...current, voiceError])
      showReply(voiceError)
      scheduleReplyExpiry()
    } finally {
      setListening(false)
      setLiveTranscript('')
    }
  }

  startListeningRef.current = () => {
    void startListening()
  }

  async function enablePermission(name: PermissionName) {
    let status: PermissionStatus = 'unsupported'
    try {
      status = await requestDevicePermission(name)
    } catch {
      status = 'denied'
    }
    const refreshed = await checkPermission(name)
    if (refreshed === 'granted') status = 'granted'
    else if (refreshed === 'denied') status = 'denied'
    else if (refreshed === 'unsupported') status = 'unsupported'
    setPermissions((current) => ({ ...current, [name]: status }))
    logActivity('Permission request', `${name}: ${status}`)
    refreshActivity()
  }

  function clearChat() {
    setMessages([])
    localStorage.removeItem(CHAT_KEY)
    logActivity('Chat cleared')
    refreshActivity()
  }

  function clearActivities() {
    clearActivityLog()
    refreshActivity()
  }

  const ringState: RingState = listening ? 'listening' : speaking ? 'speaking' : busy ? 'thinking' : 'idle'
  const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant') ?? null
  const lastUser = [...messages].reverse().find(m => m.role === 'user') ?? null
  const stageMessage = lastAssistant && lastAssistant.id !== clearedId ? lastAssistant : null
  const hasStage = Boolean(stageMessage) || showCamera || showFullHistory

  // Android hardware back: the open panel closes first, and only a second
  // press on the main screen leaves the app. The native shell calls this.
  useEffect(() => {
    const handleBack = () => {
      if (showCamera) { setShowCamera(false); return true }
      if (showQuickActions) { setShowQuickActions(false); return true }
      if (showAttachments) { setShowAttachments(false); return true }
      if (selectedImage) { setSelectedImage(null); return true }
      if (selectedFiles.length) { setSelectedFiles([]); return true }
      if (showFullHistory) { setShowFullHistory(false); return true }
      if (showSettings) { setShowSettings(false); return true }
      if (showMenu) { setShowMenu(false); return true }
      if (showActivity) { setShowActivity(false); return true }
      if (showMemory) { setShowMemory(false); return true }
      if (showReminders) { setShowReminders(false); return true }
      if (showPermissions) { setShowPermissions(false); return true }
      return false
    }

    const shell = window as unknown as { __novaBack?: () => boolean }
    shell.__novaBack = handleBack
    return () => {
      delete shell.__novaBack
    }
  }, [
    showCamera,
    showQuickActions,
    showAttachments,
    selectedImage,
    selectedFiles,
    showFullHistory,
    showSettings,
    showMenu,
    showActivity,
    showMemory,
    showReminders,
    showPermissions,
  ])

  const extras = (message: Message) => (
    <>
    <MessageExtras
      cards={message.cards}
      files={message.files}
      drafts={message.drafts}
      actions={message.actions}
      draftStatus={draftStatus}
      actionStatus={actionStatus}
      onSend={draft => void resolveDraft(draft, 'send')}
      onCancel={draft => void resolveDraft(draft, 'cancel')}
      onRunAction={action => void resolveAction(action, 'run')}
      onCancelAction={action => void resolveAction(action, 'cancel')}
    />
    </>
  )

  return (
    <main className={`app rx-app ${hasStage ? 'rx-has-stage' : ''} ${tiny ? 'rx-tiny' : ''}`}>
      <header className="rx-header">
        <div className="rx-header-main">
          <span className={`rx-brand ${backendStatus}`} aria-hidden="true" />
          <h1 className="rx-brand-name">NOVA</h1>
          <button
            type="button"
            className={`rx-icon ${showMenu ? 'on' : ''}`}
            onClick={() => setShowMenu(value => !value)}
            aria-label="Open menu"
            aria-expanded={showMenu}
          >
            <span /><span /><span />
          </button>
        </div>
        <p className="rx-mode-note">In-app assistant · online AI and tools · internet required</p>
      </header>

      <InterruptedTasksPanel />

      {showMenu && (
        <>
          <div className="rx-scrim" onClick={() => setShowMenu(false)} aria-hidden="true" />
          <section className="menu-panel">
          <button onClick={() => { setShowActivity(true); setShowMenu(false) }}>
            Activity Log
          </button>
          <button onClick={() => {
            refreshMemories()
            setShowMemory(true)
            setShowMenu(false)
          }}>
            Memory ({memories.length})
          </button>
          <button onClick={() => { setShowReminders(true); setShowMenu(false) }}>
            Reminders
          </button>
          <button onClick={() => { setShowPhoneActionHistory(true); setShowMenu(false) }}>
            Phone Action History
          </button>
          <button onClick={() => { setShowPermissions(value => !value); setShowMenu(false) }}>
            Device Permissions
          </button>
          <button onClick={() => { clearChat(); setShowMenu(false) }}>
            Clear Chat
          </button>
          <button onClick={() => { setShowSettings(true); setShowMenu(false) }}>Settings</button>
          <span className="rx-menu-sep" aria-hidden="true" />
          <button onClick={() => { setShowFullHistory(value => !value); setShowMenu(false) }}>
            {showFullHistory ? 'Card view' : 'Full history'}
          </button>
          <button onClick={() => { setTiny(value => !value); setShowMenu(false) }}>
            {tiny ? 'Leave tiny mode' : 'Tiny mode'}
          </button>
          <button onClick={() => { clearView(); setShowMenu(false) }}>Clear view</button>
          <button onClick={() => { setShowCamera(value => !value); setShowMenu(false) }}>
            {showCamera ? 'Close camera' : 'Camera'}
          </button>
          {cameraDevices.length > 1 && (
            <label className="rx-menu-field">
              <span>Camera source</span>
              <select className="rx-select" value={cameraId} onChange={event => setCameraId(event.target.value)} aria-label="Camera source">
                <option value="">Default camera</option>
                {cameraDevices.map(device => (
                  <option key={device.id} value={device.id}>{device.label}</option>
                ))}
              </select>
            </label>
          )}
        </section>
        </>
      )}
      {showPhoneActionHistory && (
        <div className="nova-knowledge-shell">
          <div className="chat-heading">
            <h3>Phone action history</h3>
            <button className="panel-close" onClick={() => setShowPhoneActionHistory(false)}>×</button>
          </div>
          <PhoneActionHistoryPanel />
        </div>
      )}
      {showSettings && (
        <section className="settings-panel" role="dialog" aria-label="NOVA Settings">
          <div className="settings-heading">
            <div><h2>Settings</h2><p>Configure NOVA's on-device provider connections.</p></div>
            <button className="panel-close" onClick={() => setShowSettings(false)}>×</button>
          </div>
          <div className="settings-token">
            <label>Biometric lock</label>
            <p>Require strong biometrics or your Android device PIN to open NOVA. The lock is checked before the app interface is shown.</p>
            <button
              type="button"
              onClick={async () => {
                try {
                  const enabled = await isBiometricEnabled()
                  const next = !enabled
                  if (next) {
                    if (!(await isBiometricAvailable())) {
                      setInAppKeysMessage('Set up a fingerprint or secure screen lock in Android Settings first.')
                      return
                    }
                  }
                  // The native plugin performs authentication before changing the stored lock state.
                  await setBiometricEnabled(next)
                  setBiometricEnabledState(next)
                  setInAppKeysMessage(next ? 'App lock enabled.' : 'App lock disabled.')
                } catch {
                  setInAppKeysMessage('Could not update the app lock setting.')
                }
              }}
            >
              {biometricEnabledState ? 'Disable lock' : 'Enable lock'}
            </button>
          </div>
          <div className="settings-token">
            <label>Provider keys (NVIDIA, Groq (image fallback), Fish Audio and Tavily)</label>
            <p>Keys are encrypted at rest with an Android Keystore-backed key. NOVA briefly uses them in memory when calling the provider you select.</p>
            <input
              type="password"
              autoComplete="off"
              placeholder="NVIDIA API key (primary AI model)"
              value={inAppKeys.nvidia}
              onChange={event => {
                setInAppKeys(current => ({ ...current, nvidia: event.target.value }))
                setInAppKeysMessage('')
              }}
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="Groq API key (optional; image understanding)"
              value={inAppKeys.groq}
              onChange={event => {
                setInAppKeys(current => ({ ...current, groq: event.target.value }))
                setInAppKeysMessage('')
              }}
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="Fish Audio API key"
              value={inAppKeys.fish}
              onChange={event => {
                setInAppKeys(current => ({ ...current, fish: event.target.value }))
                setInAppKeysMessage('')
              }}
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="Fish Audio voice id (optional)"
              value={inAppKeys.voice}
              onChange={event => {
                setInAppKeys(current => ({ ...current, voice: event.target.value }))
                setInAppKeysMessage('')
              }}
            />

            <button
              type="button"
              disabled={fishTestBusy || !inAppKeys.fish.trim()}
              onClick={async () => {
                setFishTestBusy(true)
                setInAppKeysMessage('Testing Fish Audio: saving credentials and requesting a short sample…')
                try {
                  await setDeviceKeys(inAppKeys)
                  await speakWithFishAudio('Hello, this is NOVA. Your Fish Audio voice test is working.')
                  setInAppKeysMessage('Fish Audio test passed: audio was generated and playback completed.')
                } catch (error) {
                  const message = error instanceof Error ? error.message : 'Unknown voice error.'
                  setInAppKeysMessage(message === 'Speech stopped'
                    ? 'Voice test was stopped.'
                    : `Fish Audio test failed: ${message}`)
                } finally {
                  setFishTestBusy(false)
                }
              }}
            >
              {fishTestBusy ? 'Testing Fish Audio…' : 'Test Fish Audio voice'}
            </button>
d } from './core/createId'
import { recordSentinelEvent } from './core/sentinel'
import { clearAttachmentDraft, loadAttachmentDraft, saveAttachmentDraft } from './core/attachmentDraftStore'
import { apiFetch } from './services/api'
import { getDeviceKeys, setDeviceKeys, clearDeviceKeys } from './core/deviceKeys'
import {
  type AgentAction,
  type AgentCard,
  type AgentDraft,
  type AgentFile,
  sendDraft,
  discardDraft,
  describeDraft,
  classifyAnswer,
  type Verdict,
} from './services/agentActions'
import { runPhoneAction } from './services/deviceActions'
import { issueLocalPhoneActionApproval } from './core/localPhoneActionApproval'
import { scheduleReminder as scheduleNativeReminder, cancelReminder as cancelNativeReminder } from './services/schedulerService'
import { isBiometricAvailable, isBiometricEnabled, biometricAuthenticate, setBiometricEnabled } from './services/biometricService'
import MessageExtras from './components/MessageExtras'
import AgentWorkflowMonitor from './components/AgentWorkflowMonitor'
import InterruptedTasksPanel from './components/InterruptedTasksPanel'
import PhoneActionHistoryPanel from './components/PhoneActionHistoryPanel'
import SentinelPanel from './components/SentinelPanel'
import CameraPanel from './components/CameraPanel'
import NovaRing, { type RingState } from './components/NovaRing'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { useEffect, useRef, useState } from 'react'
import { listenOnce, listenNativeLive } from './services/voiceService'
import { startReminderScheduler, loadReminders, scheduleReminderWithDelivery, cancelReminder as cancelLocalReminder, getNativeReminderId, type Reminder } from './services/reminderService'
import { listFollowUps, completeFollowUp, removeFollowUp, getFollowUpOverview, type FollowUp } from './services/followUpService'
import { captureSharedContext } from './services/sharedContext'
import {
  stopWakeWord,
} from './services/wakeWordService'
import { speakText } from './services/speechService'
import { speakWithFishAudio, stopFishAudio } from './services/fishAudioService'
import { createStreamingSpeaker, type StreamingSpeaker } from './services/streamingSpeech'
import { MAX_POLL_RETRIES, isRetryablePollStatus, pollRetryDelay } from './services/pollRetry'
import {
  checkPermission,
  requestDevicePermission,
  type PermissionName,
  type PermissionStatus,
} from './core/permissionManager'
import { createMemoryBackup, parseMemoryBackup } from './core/memoryBackup'
import {
  getMemories,
  saveMemory,
  updateMemory,
  deleteMemory,
  clearMemories,
  rankMemoriesForContext,
  updateMemorySettings,
  type MemoryItem,
} from './core/memoryManager'
import { rankMemoriesRelated } from './core/memorySearch'
import {
  getActivityLog,
  logActivity,
  clearActivityLog,
  type ActivityEvent,
} from './core/activityLogger'

async function imageFileToDataUrl(file: File): Promise<{ dataUrl: string; mime: string; size: number }> {
  const readOriginal = () => new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`Could not read ${file.name}. Try selecting it again.`))
    reader.onload = () => typeof reader.result === 'string'
      ? resolve(reader.result)
      : reject(new Error(`NOVA could not decode ${file.name}.`))
    reader.readAsDataURL(file)
  })

  // Prefer a bounded WebP rendition on supported devices; always keep the
  // original bytes when conversion is unavailable or would increase size.
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null
    try {
      bitmap = await createImageBitmap(file)
      const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (context) {
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const webp = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.82))
        if (webp && webp.type === 'image/webp' && webp.size > 0 && webp.size < file.size) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onerror = () => reject(new Error(`Could not encode ${file.name}.`))
            reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Image encoding failed.'))
            reader.readAsDataURL(webp)
          })
          return { dataUrl, mime: 'image/webp', size: webp.size }
        }
      }
    } catch {
      // Unsupported or malformed images fall back to the original file below.
    } finally {
      bitmap?.close()
    }
  }
  return { dataUrl: await readOriginal(), mime: file.type || 'application/octet-stream', size: file.size }
}

type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  cards?: AgentCard[]
  files?: AgentFile[]
  drafts?: AgentDraft[]
  actions?: AgentAction[]
  taskId?: string
}

const CHAT_KEY = 'nova-chat'
// The old client-side keyword search. Agent mode now lets NOVA decide when to search.
const LEGACY_PRESEARCH: boolean = false
// Poll fast while NOVA is streaming text so speech starts promptly; poll slowly
// while a tool round runs, where no new text can arrive.
const STREAMING_POLL_MS = 500
const TASK_POLL_MS = 1500
const permissionNames: PermissionName[] = [
  'microphone',
  'camera',
  'location',
  'notifications',
]

function cleanSpeechText(text: string): string {
  const hasMalayalam = /[\u0D00-\u0D7F]/.test(text)

  return text
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\rightarrow|\\to/g, ' leads to ')
    .replace(/\\times/g, ' times ')
    .replace(/\\div/g, ' divided by ')
    .replace(/\\approx/g, ' approximately ')
    .replace(/\\%/g, ' percent ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~#>|]/g, ' ')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[{}\[\]]/g, ' ')
    .replace(/\r?\n+/g, (_match, offset, source) => {
      if (!hasMalayalam) return ' '

      const before = source.slice(0, offset).trimEnd()
      const previous = before.slice(-1)

      return previous && !/[.!?।]$/.test(previous) ? '. ' : ' '
    })
    .replace(/\s+/g, ' ')
    .trim()
}

function loadMessages(): Message[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CHAT_KEY) || '[]')
    if (!Array.isArray(saved)) return []
    const messages = saved.filter((message: any) =>
      message &&
      typeof message.id === 'string' &&
      ['user', 'assistant'].includes(message.role) &&
      typeof message.content === 'string' &&
      message.content.length <= 4000
    ).slice(-30)

    // A persisted user turn with no assistant reply means the WebView likely
    // restarted while the request was running. Never auto-replay the request;
    // explain the interruption so the user can choose to send it again.
    if (messages.at(-1)?.role === 'user') {
      const interruptedMessage: Message = {
        id: `recovered-${messages.at(-1).id}`,
        role: 'assistant',
        content: 'NOVA restarted before completing this request. Please send it again.',
      }
      recordSentinelEvent('app-diagnostic', 'Chat recovery: previous assistant request was interrupted by an app restart')
      return [...messages, interruptedMessage].slice(-30)
    }
    return messages
  } catch {
    return []
  }
}

function persistMessages(messages: Message[]): void {
  try {
    const saved = messages.slice(-30).map(message => ({
      id: message.id,
      role: message.role,
      // Keep local recovery storage bounded. The visible in-memory message is
      // unchanged; only the durable transcript copy is capped.
      content: message.content.slice(0, 4000),
      cards: message.cards,
      files: message.files,
    }))
    localStorage.setItem(CHAT_KEY, JSON.stringify(saved))
  } catch {
    // A storage quota/private-mode failure must not interrupt the conversation.
    recordSentinelEvent('app-diagnostic', 'Chat history could not be saved to local storage')
  }
}

const formatMarkdown = (content: string) =>
  content.replace(/<br\s*\/?\s*>/gi, "  \n").replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => "\n$$\n" + math + "\n$$\n").replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => "$" + math + "$")

export default function App() {
    const requestId = useRef(0)
  const requestController = useRef<AbortController | null>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLElement | null>(null)
  const stageScrolledRef = useRef(false)
  const historyScrollTopRef = useRef(0)
  const [messages, setMessages] = useState<Message[]>(loadMessages)
  const [latestReply, setLatestReply] = useState<Message | null>(null)
  const [replyFading, setReplyFading] = useState(false)
  const replyHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const replyFadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [agentProgress, setAgentProgress] = useState('')
  const [agentProgressSteps, setAgentProgressSteps] = useState<string[]>([])
  const [liveReply, setLiveReply] = useState('')
  const [listening, setListening] = useState(false)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const wakeWordActive = false
  const [showFullHistory, setShowFullHistory] = useState(false)
  const [chatSearch, setChatSearch] = useState('')
  const [debouncedChatSearch, setDebouncedChatSearch] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedChatSearch(chatSearch), 250)
    return () => window.clearTimeout(timer)
  }, [chatSearch])
  const touchStartY = useRef(0)
  const startListeningRef = useRef<() => void>(() => {})

  const [voiceLanguage, setVoiceLanguage] = useState<'en-IN' | 'ml-IN'>(() =>
    localStorage.getItem('nova-voice-language') === 'ml-IN' ? 'ml-IN' : 'en-IN'
  )
  const [showActivity, setShowActivity] = useState(false)
  const [showMemory, setShowMemory] = useState(false)
  const [showReminders, setShowReminders] = useState(false)
  const [appLocked, setAppLocked] = useState(false)
  const [securityReady, setSecurityReady] = useState(false)
  const [biometricEnabledState, setBiometricEnabledState] = useState(false)
  const [reminderText, setReminderText] = useState('')
  const [reminderTime, setReminderTime] = useState('')
  const [reminders, setReminders] = useState<Reminder[]>(() => loadReminders())
  const [followUps, setFollowUps] = useState<FollowUp[]>(() => listFollowUps())
  const followUpOverview = getFollowUpOverview()
  const followUpPriorityById = new Map(followUpOverview.items.map(item => [item.id, item.priority]))
  const [reminderError, setReminderError] = useState('')
  const [reminderNotice, setReminderNotice] = useState('')
  const [reminderBusy, setReminderBusy] = useState(false)
  const [showPhoneActionHistory, setShowPhoneActionHistory] = useState(false)
  const [memories, setMemories] = useState<MemoryItem[]>(getMemories)
  const [memoryDraft, setMemoryDraft] = useState('')
  const [memoryDraftError, setMemoryDraftError] = useState('')
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null)
  const [editingMemoryContent, setEditingMemoryContent] = useState('')
  const [memoryEditError, setMemoryEditError] = useState('')
  const [memorySearch, setMemorySearch] = useState('')
  const [memoryImportPreview, setMemoryImportPreview] = useState<MemoryItem[] | null>(null)
  const [memoryImportMessage, setMemoryImportMessage] = useState('')
  const memoryImportInputRef = useRef<HTMLInputElement>(null)
  const [showMenu, setShowMenu] = useState(false)
  const [showQuickActions, setShowQuickActions] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showCamera, setShowCamera] = useState(false)
  const [draftStatus, setDraftStatus] = useState<Record<string, string>>({})
  const [inAppKeys, setInAppKeys] = useState({
    groq: '',
    nvidia: '',
    fish: '',
    tavily: '',
    voice: '',
  })
  const [inAppKeysMessage, setInAppKeysMessage] = useState('Loading encrypted phone storage…')
  const [fishTestBusy, setFishTestBusy] = useState(false)
  useEffect(() => {
    let active = true
    void getDeviceKeys().then(keys => {
      if (active) {
        setInAppKeys(keys)
        setInAppKeysMessage('Credentials loaded from encrypted Android storage.')
      }
    }).catch(() => {
      if (active) setInAppKeysMessage('Encrypted storage could not be opened. Existing credentials were not changed.')
    })
    return () => { active = false }
  }, [])

  const confirmingRef = useRef(false)
  const pendingConfirmationRef = useRef<
    | { kind: 'draft'; item: AgentDraft; handled: boolean }
    | { kind: 'action'; item: AgentAction; handled: boolean }
    | null
  >(null)
  const [actionStatus, setActionStatus] = useState<Record<string, string>>({})
  const [muted, setMuted] = useState(false)
  const mutedRef = useRef(false)
  const streamSpeakerRef = useRef<StreamingSpeaker | null>(null)
  const [tiny, setTiny] = useState(false)
  const [clearedId, setClearedId] = useState<string | null>(null)
  const [lastModel, setLastModel] = useState('')
  const [cameraDevices, setCameraDevices] = useState<{ id: string; label: string }[]>([])
  const [cameraId, setCameraId] = useState('')
  const [showAttachments, setShowAttachments] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [selectedImage, setSelectedImage] = useState<string | null>(null)
  const [selectedFiles, setSelectedFiles] = useState<Array<{ name: string; mime: string; size: number; text?: string; dataUrl?: string; truncated?: boolean }>>([])
  const attachmentDraftHydrated = useRef(false)
  useEffect(() => {
    let active = true
    void loadAttachmentDraft().then(draft => {
      if (!active) return
      if (draft) {
        setSelectedImage(current => current || draft.image)
        setSelectedFiles(current => current.length ? current : draft.files)
        recordSentinelEvent('app-diagnostic', 'Attachment recovery: saved local attachments restored after app restart')
      }
      attachmentDraftHydrated.current = true
    }).catch(() => {
      if (!active) return
      attachmentDraftHydrated.current = true
      recordSentinelEvent('app-diagnostic', 'Attachment recovery: saved local attachments could not be read')
    })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!attachmentDraftHydrated.current) return
    void saveAttachmentDraft(selectedImage, selectedFiles).catch(() => {
      recordSentinelEvent('app-diagnostic', 'Attachment recovery: local attachment draft could not be saved')
    })
  }, [selectedImage, selectedFiles])
  const [isReadingAttachments, setIsReadingAttachments] = useState(false)
  const [showPermissions, setShowPermissions] = useState(false)
  const [activities, setActivities] = useState<ActivityEvent[]>(getActivityLog)
  const [backendStatus, setBackendStatus] = useState<'checking' | 'online' | 'offline'>('checking')
  const [permissions, setPermissions] = useState<Record<PermissionName, PermissionStatus>>({
    microphone: 'prompt',
    camera: 'prompt',
    location: 'prompt',
    notifications: 'prompt',
  })

  function dismissReply() {
    if (replyHideTimer.current) clearTimeout(replyHideTimer.current)
    replyHideTimer.current = null

    if (replyFadeTimer.current) clearTimeout(replyFadeTimer.current)
    setReplyFading(true)

    replyFadeTimer.current = setTimeout(() => {
      setLatestReply(null)
      setReplyFading(false)
      replyFadeTimer.current = null
    }, 350)
  }

  function showReply(message: Message) {
    if (replyHideTimer.current) clearTimeout(replyHideTimer.current)
    if (replyFadeTimer.current) clearTimeout(replyFadeTimer.current)
    setLatestReply(message)
    setReplyFading(false)
  }

  function scheduleReplyExpiry() {
    if (replyHideTimer.current) clearTimeout(replyHideTimer.current)
    replyHideTimer.current = setTimeout(dismissReply, 7000)
  }

  useEffect(() => {
    return () => {
      if (replyHideTimer.current) clearTimeout(replyHideTimer.current)
      if (replyFadeTimer.current) clearTimeout(replyFadeTimer.current)
    }
  }, [])

  useEffect(() => {
    void startReminderScheduler().then(() => setReminders(loadReminders()))
    const shared = captureSharedContext()
    if (shared) setInput((current) => current || shared)
  }, [])

  useEffect(() => {
    if (showReminders) {
      setReminders(loadReminders())
      setFollowUps(listFollowUps())
    }
  }, [showReminders])

  useEffect(() => {
    const handleVisibility = () => {
      const visible = document.visibilityState === 'visible'
      // Re-lock whenever the WebView leaves the foreground; the existing lock gate
      // will require native biometric/device-credential authentication on return.
      if (!visible && biometricEnabledState) {
        recordSentinelEvent('app-diagnostic', 'Security gate: app locked after leaving foreground')
        setAppLocked(true)
      }
      if (visible) {
        window.dispatchEvent(new Event('online'))
        // Android may deliver a reminder while NOVA is backgrounded. Reconcile
        // native alarm state whenever the user returns so the inbox never keeps
        // showing stale "scheduled" or "blocked" delivery information.
        void startReminderScheduler().then(() => {
          setReminders(loadReminders())
          setFollowUps(listFollowUps())
        })
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [biometricEnabledState])

  useEffect(() => {
    let active = true

    const checkBackend = async () => {
      if (!navigator.onLine) {
        if (active) setBackendStatus('offline')
        return
      }

      try {
        const response = await apiFetch('/api/status', {
          method: 'GET',
          cache: 'no-store',
        }, 10000)

        if (!response.ok) throw new Error('Backend unavailable')

        const data = await response.json()
        if (!data.online) throw new Error('Backend offline')

        if (active) setBackendStatus('online')
      } catch {
        if (active) setBackendStatus('offline')
      }
    }

    const handleOnline = () => { void checkBackend() }
    const handleOffline = () => setBackendStatus('offline')

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    void checkBackend()
    const timer = setInterval(checkBackend, 30000)

    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  // Wake-word listening is intentionally disabled: it continuously uses the microphone and CPU.
  // NOVA remains tap-to-talk; no background microphone service starts automatically.

  useEffect(() => {
    localStorage.setItem('nova-voice-language', voiceLanguage)
  }, [voiceLanguage])

  const [securityCheckError, setSecurityCheckError] = useState('')

  const verifySecuritySettings = async () => {
    recordSentinelEvent('app-diagnostic', 'Security gate: checking device lock setting')
    setSecurityReady(false)
    setSecurityCheckError('')
    try {
      const enabled = await isBiometricEnabled()
      setBiometricEnabledState(enabled)
      setAppLocked(enabled)
      setSecurityReady(true)
      recordSentinelEvent('app-diagnostic', `Security gate: settings verified; biometric lock ${enabled ? 'enabled' : 'disabled'}`)
    } catch {
      // Fail closed: never interpret a failed native settings read as "lock disabled".
      setAppLocked(true)
      setSecurityCheckError('NOVA could not verify its lock setting. Retry the check before continuing.')
      setSecurityReady(true)
      recordSentinelEvent('app-diagnostic', 'Security gate: native lock-setting check failed')
    }
  }

  useEffect(() => {
    let active = true
    recordSentinelEvent('app-diagnostic', 'Security gate: startup lock-setting check started')
    void isBiometricEnabled().then(enabled => {
      if (!active) return
      setBiometricEnabledState(enabled)
      if (enabled) setAppLocked(true)
      setSecurityReady(true)
      recordSentinelEvent('app-diagnostic', `Security gate: startup settings verified; biometric lock ${enabled ? 'enabled' : 'disabled'}`)
    }).catch(() => {
      if (!active) return
      setAppLocked(true)
      setSecurityCheckError('NOVA could not verify its lock setting. Retry the check before continuing.')
      setSecurityReady(true)
      recordSentinelEvent('app-diagnostic', 'Security gate: startup native lock-setting check failed')
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!appLocked || securityCheckError) return
    void biometricAuthenticate('NOVA', 'Unlock NOVA').then(ok => {
      if (ok) setAppLocked(false)
    })
  }, [appLocked, securityCheckError])

  useEffect(() => {
    if (!showFullHistory) return
    const stage = stageRef.current
    if (!stage) return
    const frame = window.requestAnimationFrame(() => {
      stage.scrollTop = historyScrollTopRef.current
    })
    return () => window.cancelAnimationFrame(frame)
  }, [showFullHistory])

  useEffect(() => {
    persistMessages(messages)
    const container = messagesContainerRef.current
    if (container) container.scrollTop = container.scrollHeight
    const stage = stageRef.current
    if (stage) stage.scrollTo({ top: stage.scrollHeight, behavior: 'smooth' })
  }, [messages])

  const refreshPermissions = async () => {
    const items = await Promise.all(permissionNames.map(async (name) => [name, await checkPermission(name)] as const))
    setPermissions((current) => {
      const next = { ...current }
      items.forEach(([name, status]) => { next[name] = status })
      return next
    })
  }

  useEffect(() => {
    void refreshPermissions()
    const handleResume = () => {
      if (document.visibilityState === 'visible') void refreshPermissions()
    }
    document.addEventListener('visibilitychange', handleResume)
    window.addEventListener('focus', handleResume)
    return () => {
      document.removeEventListener('visibilitychange', handleResume)
      window.removeEventListener('focus', handleResume)
    }
  }, [])

  function handleFileSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length) return

    const MAX_FILE_BYTES = 5 * 1024 * 1024
    const MAX_BATCH_BYTES = 5 * 1024 * 1024
    const oversized = files.find(file => file.size > MAX_FILE_BYTES)
    if (oversized) {
      alert(`${oversized.name} is larger than NOVA's 5 MB per-file limit. Choose a smaller file.`)
      return
    }
    if (files.reduce((total, file) => total + file.size, 0) > MAX_BATCH_BYTES) {
      alert('The selected files exceed NOVA\'s 5 MB total attachment limit. Attach fewer or smaller files.')
      return
    }

    const imageFiles = files.filter(file => file.type.startsWith('image/'))
    if (imageFiles.some(file => file.size > 5 * 1024 * 1024)) {
      alert('Each image must be smaller than 5 MB.')
      return
    }

    const readFile = (file: File, asText: boolean) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(new Error(`Could not read ${file.name}. Try selecting it again.`))
      reader.onabort = () => reject(new Error(`Reading ${file.name} was cancelled.`))
      reader.onload = () => typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error(`NOVA could not decode ${file.name}.`))
      if (asText) reader.readAsText(file)
      else reader.readAsDataURL(file)
    })

    setIsReadingAttachments(true)
    void (async () => {
      try {
        const [firstImage, ...extraImages] = imageFiles
        const otherFiles = [...extraImages, ...files.filter(file => !file.type.startsWith('image/'))]
        const [imageData, attachments] = await Promise.all([
          firstImage ? imageFileToDataUrl(firstImage) : Promise.resolve(null),
          Promise.all(otherFiles.map(async file => {
            const textLike = file.type.startsWith('text/') || /\.(txt|md|markdown|csv|tsv|json|jsonl|log|xml|ya?ml|html?|css|js|jsx|ts|tsx|py|java|kt|c|h|cpp|sh|sql|ini|conf|srt|vtt)$/i.test(file.name)
            if (textLike) {
              const fullText = await readFile(file, true)
              const maxChars = 40000
              return {
                name: file.name,
                mime: file.type || 'text/plain',
                size: file.size,
                text: fullText.slice(0, maxChars),
                ...(fullText.length > maxChars ? { truncated: true } : {}),
              }
            }
            const image = file.type.startsWith('image/')
              ? await imageFileToDataUrl(file)
              : null
            return {
              name: file.name,
              mime: image?.mime || file.type || 'application/octet-stream',
              size: image?.size ?? file.size,
              dataUrl: image?.dataUrl ?? await readFile(file, false),
            }
          })),
        ])
        if (imageData) setSelectedImage(imageData.dataUrl)
        if (attachments.length) setSelectedFiles(current => [...current, ...attachments])
        setShowAttachments(false)
      } catch (error) {
        alert(error instanceof Error ? error.message : 'One or more files could not be read. Try selecting them again.')
      } finally {
        setIsReadingAttachments(false)
      }
    })()
  }
  function refreshActivity() {
    setActivities(getActivityLog())
  }

  function refreshMemories() {
    setMemories(getMemories())
  }

  function exportMemoryBackup() {
    try {
      const backup = createMemoryBackup(getMemories())
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'nova-memory-backup.json'
      link.click()
      URL.revokeObjectURL(url)
      setMemoryImportMessage('Backup exported. Store this readable, unencrypted JSON file securely.')
    } catch {
      setMemoryImportMessage('Could not create the memory backup.')
    }
  }

  async function previewMemoryBackup(file?: File) {
    if (!file) return
    try {
      setMemoryImportPreview(parseMemoryBackup(await file.text()))
      setMemoryImportMessage('Backup validated. Review the preview before importing.')
    } catch (error) {
      setMemoryImportPreview(null)
      setMemoryImportMessage(error instanceof Error ? error.message : 'Backup could not be read.')
    }
  }

  function confirmMemoryImport() {
    if (!memoryImportPreview) return
    let imported = 0
    for (const item of memoryImportPreview) {
      const current = getMemories()
      if (current.length >= 500) break
      const before = current.length
      try {
        const saved = saveMemory(item.content)
        if (getMemories().length > before) {
          imported += 1
          updateMemorySettings(saved.id, {
            pinned: item.pinned,
            importance: item.importance,
            expiresAt: item.expiresAt !== null && item.expiresAt <= Date.now() ? null : item.expiresAt,
          })
        }
      } catch { /* Skip invalid item; preserve existing memories. */ }
    }
    setMemoryImportPreview(null)
    setMemoryImportMessage('Imported ' + imported + ' new memories. Existing duplicates were left unchanged.')
    refreshMemories()
  }

  function needsWeather(text: string): boolean {
    const value = text.toLowerCase()

    return (
      /\b(weather|forecast|temperature|humidity|rainfall|will it rain|is it going to rain|rain tomorrow|rain today|weather tomorrow|weather today)\b/i.test(value) ||
      /കാലാവസ്ഥ|താപനില|മഴ പെയ്യുമോ|മഴ ഉണ്ടോ|മഴ വരുമോ|ഇന്ന് മഴ|നാളെ മഴ|ഇന്നത്തെ കാലാവസ്ഥ|നാളത്തെ കാലാവസ്ഥ/i.test(value) ||
      /\b(mazha peyyumo|mazha undo|mazha varumo|nale mazha|innu mazha|innathe weather|nale weather|weather engane und)\b/i.test(value)
    )
  }

  function getWeatherLocation(text: string): string {
    const cleaned = text.trim().replace(/[?.!,]+$/g, '')

    const patterns = [
      /\b(?:weather|forecast|temperature|rainfall)\s+(?:in|for|at|near)\s+(.+?)(?=\s+(?:today|tomorrow|now|currently|please)\b|$)/i,
      /\b(?:in|for|at|near)\s+(.+?)(?=\s+(?:weather|forecast|temperature|rainfall|today|tomorrow|now|please)\b|$)/i,
      /\b(?:weather|forecast)\s+([a-z][a-z\s-]{1,50})$/i,
      /\b([a-z][a-z\s-]{1,50}?)\s+(?:weather|forecast)$/i,
      /\b([a-z][a-z\s-]{1,50}?)\s+(?:il|ile)\s+(?:mazha|weather|forecast)\b/i
    ]

    for (const pattern of patterns) {
      const match = cleaned.match(pattern)
      const location = match?.[1]?.trim()

      if (
        location &&
        !/^(today|tomorrow|now|currently|please|weather|forecast|temperature)$/i.test(location)
      ) {
        return location
      }
    }

    return ''
  }

  function needsWebSearch(text: string): boolean {
    const value = text.toLowerCase()
    return /\\b(search|google|look up|find online|browse|internet|real[- ]time|latest|current)\\b/i.test(value) ||
      /\\b(search cheyy|google cheyy|online nokk|internetil nokk)\\w*/i.test(value)
  }

  async function sendMessage(text = input, imageOverride?: string) {
    const content = text.trim()
    const pending = pendingConfirmationRef.current
    if (pending && content) {
      const verdict = classifyAnswer(content)
      if (verdict === 'yes' || verdict === 'no') {
        pending.handled = true
        pendingConfirmationRef.current = null
        const result = pending.kind === 'draft'
          ? await resolveDraft(pending.item, verdict === 'yes' ? 'send' : 'cancel')
          : await resolveAction(pending.item, verdict === 'yes' ? 'run' : 'cancel')
        const userMessage: Message = { id: createId(), role: 'user', content }
        const assistantMessage: Message = { id: createId(), role: 'assistant', content: result }
        const nextMessages = [...messages, userMessage, assistantMessage].slice(-30)
        persistMessages(nextMessages)
        setMessages(nextMessages)
        setInput('')
        showReply(assistantMessage)
        await speakNow(result)
        return
      }
    }
    const imageToSend = imageOverride ?? selectedImage
    const filesToSend = selectedFiles
    if (!content && !imageToSend && !filesToSend.length) return
    dismissReply()
    void stopWakeWord()
    requestController.current?.abort()
    const currentRequest = ++requestId.current
    const controller = new AbortController()
    requestController.current = controller
    stopFishAudio()
window.speechSynthesis?.cancel?.()

    // Speech follows the stream: reveal voice-first text only after audio starts.
    recordSentinelEvent('app-diagnostic', 'Assistant task: request started')
    streamSpeakerRef.current?.stop()
    let latestPartialText = ''
    const streamSpeaker = createStreamingSpeaker({
      clean: cleanSpeechText,
      isMuted: () => mutedRef.current,
      language: voiceLanguage,
      onSpeechStart: () => {
        if (currentRequest !== requestId.current) return
        recordSentinelEvent('app-diagnostic', 'Assistant task: voice playback started')
        setSpeaking(true)
        setLiveReply(latestPartialText)
      },
    })
    streamSpeakerRef.current = streamSpeaker

    const fileBlock = filesToSend.length
      ? filesToSend.map(f => f.text
          ? `\n\nAttached file: ${f.name}${f.truncated ? ' (first 40,000 characters only; content is truncated)' : ''}\n\`\`\`\n${f.text}\n\`\`\``
          : `\n\nAttached file: ${f.name} (${f.mime || 'unknown type'}, ${Math.max(1, Math.round(f.size / 1024))} KB). Its binary data is included with this request and is available to the process_attachment tool. Do not ask the user to attach it again.`
        ).join('')
      : ''
    const outgoing = `${content}${fileBlock}`.trim()
    const attachmentsForAgent = filesToSend.length
      ? filesToSend.map(f => ({
          name: f.name,
          mime: f.mime,
          size: f.size,
          ...(f.text ? { text: f.text } : {}),
          ...(f.truncated ? { truncated: true } : {}),
          ...(f.dataUrl ? { dataUrl: f.dataUrl } : {}),
        }))
      : undefined
    const imageAttachmentForAgent = imageToSend
      ? {
          name: `attached-image.${(imageToSend.match(/^data:image\/([a-z0-9+.-]+)/i)?.[1] || 'jpeg').replace('jpeg', 'jpg')}`,
          mime: imageToSend.match(/^data:(image\/[a-z0-9+.-]+)/i)?.[1] || 'image/jpeg',
          dataUrl: imageToSend,
        }
      : undefined
    // Keep every selected file, including an image plus another attachment.
    const allAttachmentsForAgent = [
      ...(imageAttachmentForAgent ? [imageAttachmentForAgent] : []),
      ...(attachmentsForAgent || []),
    ]
    const attachmentForAgent = allAttachmentsForAgent.length === 1 ? allAttachmentsForAgent[0] : undefined

    const userMessage: Message = {
      id: createId(),
      role: 'user',
      content: outgoing || 'Please describe this image.',
    }
    const nextMessages = [...messages, userMessage].slice(-30)
    // Persist the user's turn before starting network/agent work. If Android
    // kills the WebView now, the submitted prompt remains in chat history.
    persistMessages(nextMessages)
    setMessages(nextMessages)
    setInput('')
    // Keep attachments in the composer until the task succeeds. If the provider
    // or network fails, the user can retry without selecting the files again.
    setLiveReply('')
    setAgentProgressSteps([])
    setBusy(true)
    recordSentinelEvent('app-diagnostic', 'Assistant task: waiting for response')
    logActivity('Message sent', content.slice(0, 80))
    refreshActivity()

    try {
      let webResults: any[] = []
      let webSearchStatus = "not_requested"

      if (LEGACY_PRESEARCH && needsWeather(content)) {
        const location = getWeatherLocation(content)
        if (!location) {
          webSearchStatus = "location_required"
        } else {
          try {
            const weatherResponse = await apiFetch('/api/weather', {
              signal: controller.signal,
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ location }),
            })
            if (weatherResponse.ok) {
              const weatherData = await weatherResponse.json()
              webResults.push({
                title: `Live weather for ${weatherData.location.name} - Open-Meteo`,
                url: 'https://open-meteo.com/',
                content: JSON.stringify(weatherData),
              })
              webSearchStatus = "available"
            } else {
              webSearchStatus = weatherResponse.status === 503
                ? "not_configured" : "unavailable"
            }
          } catch (error) {
            if (controller.signal.aborted) throw error
            webSearchStatus = "unavailable"
          }
        }
      } else if (LEGACY_PRESEARCH && needsWebSearch(content)) {
        try {
          const searchResponse = await apiFetch('/api/search', {
            signal: controller.signal,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: content }),
          })
          if (searchResponse.ok) {
            const searchData = await searchResponse.json()
            if (Array.isArray(searchData.results)) webResults = searchData.results
            webSearchStatus = webResults.length ? "available" : "no_results"
          } else {
            webSearchStatus = searchResponse.status === 503
              ? "not_configured" : "unavailable"
          }
        } catch (error) {
          if (controller.signal.aborted) throw error
          webSearchStatus = "unavailable"
        }
      }

      setAgentProgress('NOVA is starting your task...')

      const startResponse = await apiFetch('/api/agent', {
        signal: controller.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memories: rankMemoriesForContext(
            getMemories(),
            nextMessages[nextMessages.length - 1]?.content || '',
            8
          ).map(memory => memory.content),
          webResults,
          webSearchStatus,
          ...(attachmentForAgent ? { attachment: attachmentForAgent } : {}),
          ...(allAttachmentsForAgent.length > 1 ? { attachments: allAttachmentsForAgent } : {}),
          messages: nextMessages.map(({ role, content: messageContent }, index) => ({
            role,
            content: imageToSend && index === nextMessages.length - 1
              ? [
                  { type: 'text', text: messageContent },
                  { type: 'image_url', image_url: { url: imageToSend } },
                ]
              : messageContent,
          })),
        }),
      }, 20000)

      const startPayload = await startResponse.json()
      if (!startResponse.ok) {
        if (startResponse.status === 503) setShowSettings(true)
        throw new Error(startPayload.error || 'NOVA could not start the task.')
      }

      if (typeof startPayload.taskId !== 'string') {
        throw new Error('NOVA did not return a task ID.')
      }

      const taskId = startPayload.taskId
      const requestCancellation = () => {
        void apiFetch(
          `/api/agent/tasks/${encodeURIComponent(taskId)}/cancel`,
          { method: 'POST' },
          10000
        ).catch(() => {
          // The server may already have completed the task or the connection may be offline.
        })
      }
      controller.signal.addEventListener('abort', requestCancellation, { once: true })
      if (controller.signal.aborted) requestCancellation()

      const deadline = Date.now() + 60 * 60 * 1000
      let data: any = null
      // Start fast to catch the first tokens, then follow what the task reports.
      let pollDelay = STREAMING_POLL_MS
      let pollFailures = 0
      // A dropped connection must never end a task that is still running on the
      // server: wait and ask again, so the answer is not lost.
      const retryPoll = () => {
        if (controller.signal.aborted) return false
        pollFailures += 1
        if (pollFailures > MAX_POLL_RETRIES) return false
        const delay = pollRetryDelay(pollFailures)
        setAgentProgress(`Connection to NOVA lost. Retrying in ${Math.round(delay / 1000)}s...`)
        pollDelay = delay
        return true
      }

      while (!data) {
        if (controller.signal.aborted) {
          throw new DOMException('Request cancelled', 'AbortError')
        }

        if (Date.now() > deadline) {
          // Stop the in-app task too; otherwise it could keep using provider
          // tokens after the UI has already given up waiting.
          requestCancellation()
          throw new Error('This task took too long. Please try again.')
        }

        // Interruptible wait: cancelling must not sit through a retry backoff.
        await new Promise<void>(resolve => {
          const done = () => {
            clearTimeout(timer)
            controller.signal.removeEventListener('abort', done)
            resolve()
          }
          const timer = setTimeout(done, pollDelay)
          controller.signal.addEventListener('abort', done, { once: true })
        })

        let statusResponse: Response
        let statusPayload: any

        try {
          statusResponse = await apiFetch(
            `/api/agent/tasks/${encodeURIComponent(taskId)}`,
            { signal: controller.signal },
            20000
          )
          statusPayload = await statusResponse.json()
        } catch (error) {
          if (retryPoll()) continue
          requestCancellation()
          throw error
        }

        if (!statusResponse.ok) {
          if (isRetryablePollStatus(statusResponse.status) && retryPoll()) continue
          // A permanent polling error must not leave the background task running.
          requestCancellation()
          throw new Error(statusPayload.error || 'Could not retrieve task progress.')
        }

        pollFailures = 0

        const progress = Array.isArray(statusPayload.progress)
          ? statusPayload.progress
          : []

        const latestProgress = progress[progress.length - 1]

        if (typeof latestProgress?.message === 'string') {
          setAgentProgress(latestProgress.message)
        }

        const stepMessages = progress
          .map((entry: any) => (typeof entry?.message === 'string' ? entry.message : ''))
          .filter(Boolean)
        const deduped = stepMessages.filter((message: string, index: number) => index === 0 || message !== stepMessages[index - 1])
        setAgentProgressSteps(deduped)

        const partialText = typeof statusPayload.partial === 'string' ? statusPayload.partial : ''
        pollDelay = partialText.trim() ? STREAMING_POLL_MS : TASK_POLL_MS

        if (partialText.trim()) {
          latestPartialText = partialText
          streamSpeaker.update(partialText)
          if (mutedRef.current) setLiveReply(partialText)
        } else if (statusPayload.status === 'running') {
          // A tool round starts a fresh answer: never leave the old text on screen.
          // A finished task also has no partial, but keeping the stream intact
          // lets finish() recognise the text it has already spoken.
          setLiveReply('')
          streamSpeaker.update('')
        }

        if (statusPayload.status === 'failed') {
          throw new Error(statusPayload.error || 'NOVA could not complete the task.')
        }
        if (statusPayload.status === 'cancelled') {
          throw new DOMException('NOVA task cancelled', 'AbortError')
        }

        if (statusPayload.status === 'completed') {
          data = statusPayload.result
          if (!data || typeof data.reply !== 'string') {
            throw new Error('NOVA returned an invalid task result.')
          }
        }

        if (statusPayload.status === 'incomplete') {
          data = statusPayload.result
          if (!data || typeof data.reply !== 'string') {
            throw new Error('NOVA returned an invalid incomplete-task report.')
          }
        }
      }

      if (currentRequest !== requestId.current) return
      if (typeof data.reply !== 'string') {
        throw new Error(data.error || 'NOVA could not reply.')
      }

      // The request is complete: only now release the selected attachment data.
      setSelectedImage(null)
      setSelectedFiles([])
      void clearAttachmentDraft().catch(() => {
        recordSentinelEvent('app-diagnostic', 'Attachment recovery: completed attachment draft could not be cleared')
      })
      setLastModel(typeof data.model === 'string' ? data.model : '')

      const assistantMessage: Message = {
        id: createId(),
        role: 'assistant',
        content: data.reply,
        cards: Array.isArray(data.cards) && data.cards.length ? data.cards : undefined,
        files: Array.isArray(data.files) && data.files.length ? data.files : undefined,
        drafts: Array.isArray(data.drafts) && data.drafts.length ? data.drafts : undefined,
        actions: Array.isArray(data.actions) && data.actions.length ? data.actions : undefined,
        taskId,
      }
      recordSentinelEvent('app-diagnostic', 'Assistant task: response received')
      setMessages((current) => [...current, assistantMessage].slice(-40))
      showReply(assistantMessage)
      setBusy(false)
            logActivity(
        'NOVA replied',
        `Model: ${data.model || 'Unknown'} | ${data.reply.slice(0, 80)}`
      )
      refreshActivity()

      

      try {
        if (mutedRef.current) {
          streamSpeaker.stop()
        } else {
          // Reads only what has not been heard yet, so a streamed answer is never
          // repeated and a short reply is still read once.
          recordSentinelEvent('app-diagnostic', 'Assistant task: final voice playback requested')
          setSpeaking(true)
          await streamSpeaker.finish(data.reply)
          recordSentinelEvent('app-diagnostic', 'Assistant task: final voice playback finished')
        }
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          console.warn('Voice output unavailable:', error)
        }
      } finally {
        if (currentRequest === requestId.current) {
          setSpeaking(false)
          scheduleReplyExpiry()
        }
      }

      // A clear user send command is authorization for that exact message.
      // Start its available send/handoff path immediately; draft-only requests
      // continue to use the review flow.
      if (currentRequest === requestId.current && assistantMessage.drafts?.length) {
        const directSends = assistantMessage.drafts.filter(draft => draft.sendNow)
        const reviewDrafts = assistantMessage.drafts.filter(draft => !draft.sendNow)
        for (const draft of directSends) {
          const result = await resolveDraft(draft, 'send')
          logActivity('Message handoff', `${draft.kind} to ${draft.to}: ${result}`)
          refreshActivity()
          await speakNow(result)
        }
        if (reviewDrafts.length) await confirmDraftsByVoice(reviewDrafts)
      }

      // Phone actions the user asked for run at once; the rest wait for a yes.
      if (currentRequest === requestId.current && assistantMessage.actions?.length) {
        const direct = assistantMessage.actions.filter(action => action.runNow)
        const ask = assistantMessage.actions.filter(action => !action.runNow)
        for (const action of direct) {
          const spoken = await resolveAction(action, 'run')
          logActivity('Phone action', action.summary)
          refreshActivity()
          await speakNow(spoken)
        }
        if (ask.length) await confirmActionsByVoice(ask)
      }
    } catch (error) {
      if (controller.signal.aborted || currentRequest !== requestId.current) return

      recordSentinelEvent('app-diagnostic', 'Assistant task: request failed')
      const message = error instanceof Error ? error.message : 'Something went wrong.'
      const errorReply: Message = {
        id: createId(),
        role: 'assistant',
        content: `Sorry, ${message}`,
      }
      setMessages((current) => [...current, errorReply])
      showReply(errorReply)
      scheduleReplyExpiry()
    } finally {
  streamSpeaker.stop()
  if (currentRequest === requestId.current) {
    recordSentinelEvent('app-diagnostic', 'Assistant task: request lifecycle ended')
    setBusy(false)
    setAgentProgress('')
    setLiveReply('')
    requestController.current = null
  }
}
  }

  async function resolveDraft(draft: AgentDraft, action: 'send' | 'cancel'): Promise<string> {
    if (action === 'cancel') {
      await discardDraft(draft.id)
      setDraftStatus(current => ({ ...current, [draft.id]: 'Cancelled. Nothing was sent.' }))
      return 'Okay. I will not send it.'
    }
    const result = await sendDraft(draft)
    setDraftStatus(current => ({ ...current, [draft.id]: result.text }))
    return result.spoken
  }

  async function speakNow(text: string) {
    if (mutedRef.current) return
    setSpeaking(true)
    try {
      await speakWithFishAudio(cleanSpeechText(text))
    } catch {
      try {
        await speakText(cleanSpeechText(text))
      } catch {
        /* voice output unavailable */
      }
    } finally {
      setSpeaking(false)
    }
  }

  // Reads the draft aloud, asks "Shall I send it?" and acts only on a clear yes.
  // Silence, noise or anything unclear never sends. The yes/no rules live in classifyAnswer.
  async function confirmDraftsByVoice(drafts: AgentDraft[]) {
    if (confirmingRef.current || mutedRef.current) return
    confirmingRef.current = true
    try {
      for (const draft of drafts) {
        const pending = { kind: 'draft' as const, item: draft, handled: false }
        pendingConfirmationRef.current = pending
        await speakNow(describeDraft(draft))
        for (let attempt = 0; attempt < 3; attempt++) {
          let heard = ''
          try {
            setListening(true)
            heard = await listenOnce(voiceLanguage)
          } catch {
            heard = ''
          } finally {
            setListening(false)
          }
          if (pending.handled || pendingConfirmationRef.current !== pending) break
          const verdict = classifyAnswer(heard)
          if (verdict === 'yes') {
            pendingConfirmationRef.current = null
            await speakNow(await resolveDraft(draft, 'send'))
            break
          }
          if (verdict === 'no') {
            pendingConfirmationRef.current = null
            await speakNow(await resolveDraft(draft, 'cancel'))
            break
          }
          if (verdict === 'edit') {
            pendingConfirmationRef.current = null
            await resolveDraft(draft, 'cancel')
            confirmingRef.current = false
            void sendMessage(
              `Revise this draft (${draft.kind} to ${draft.to}, subject "${draft.subject}", body "${draft.body}"). The user said: ${heard}`
            )
            return
          }
          await speakNow(
            attempt < 2
              ? 'Sorry. Please say yes to send it, or no to cancel.'
              : 'I did not hear a clear answer, so I have not sent it. The draft is still on screen.'
          )
        }
      }
    } finally {
      confirmingRef.current = false
    }
  }

  async function resolveAction(action: AgentAction, mode: 'run' | 'cancel'): Promise<string> {
    if (mode === 'cancel') {
      setActionStatus(current => ({ ...current, [action.id]: 'Cancelled.' }))
      return 'Okay. I will not do it.'
    }
    // Create a short-lived exact-action capability for the local API. Routine actions reach
    // this path automatically; the call path reaches it only after explicit confirmation.
    const approvedAction = { ...action, approvalToken: issueLocalPhoneActionApproval({ id: action.id, kind: action.kind, params: action.params }) }
    const result = await runPhoneAction(approvedAction)
    setActionStatus(current => ({ ...current, [action.id]: result.text }))
    return result.spoken
  }

  async function askVoiceVerdict(prompt: string): Promise<{ verdict: Verdict; heard: string }> {
    await speakNow(prompt)
    for (let attempt = 0; attempt < 3; attempt++) {
      let heard = ''
      try {
        setListening(true)
        heard = await listenOnce(voiceLanguage)
      } catch {
        heard = ''
      } finally {
        setListening(false)
      }
      const verdict = classifyAnswer(heard)
      if (verdict === 'yes' || verdict === 'no' || verdict === 'edit') return { verdict, heard }
      await speakNow(
        attempt < 2
          ? 'Sorry. Please say yes or no.'
          : 'I did not hear a clear answer, so I have not done it. It is still on screen.'
      )
    }
    return { verdict: 'unclear', heard: '' }
  }

  async function confirmActionsByVoice(actions: AgentAction[]) {
    if (confirmingRef.current || mutedRef.current) return
    confirmingRef.current = true
    try {
      for (const action of actions) {
        const pending = { kind: 'action' as const, item: action, handled: false }
        pendingConfirmationRef.current = pending
        const { verdict, heard } = await askVoiceVerdict(`${action.summary}. Shall I do it?`)
        if (pending.handled || pendingConfirmationRef.current !== pending) continue
        if (verdict === 'yes') {
          pendingConfirmationRef.current = null
          await speakNow(await resolveAction(action, 'run'))
        } else if (verdict === 'no') {
          pendingConfirmationRef.current = null
          await speakNow(await resolveAction(action, 'cancel'))
        } else if (verdict === 'edit') {
          pendingConfirmationRef.current = null
          await resolveAction(action, 'cancel')
          confirmingRef.current = false
          void sendMessage(`Change this proposed action (${action.summary}). The user said: ${heard}`)
          return
        }
      }
    } finally {
      confirmingRef.current = false
    }
  }



  function toggleMute() {
    const next = !mutedRef.current
    mutedRef.current = next
    setMuted(next)
    if (!next) return

    // Muting silences NOVA at once, including speech that is already playing.
    streamSpeakerRef.current?.stop()
    stopFishAudio()
    window.speechSynthesis?.cancel?.()
    setSpeaking(false)
  }

  function clearView() {
    dismissReply()
    setShowFullHistory(false)
    const latest = [...messages].reverse().find(m => m.role === 'assistant')
    if (latest) setClearedId(latest.id)
  }

  async function refreshCameras() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      setCameraDevices(
        devices
          .filter(device => device.kind === 'videoinput' && device.deviceId)
          .map((device, index) => ({ id: device.deviceId, label: device.label || `Camera ${index + 1}` }))
      )
    } catch {
      setCameraDevices([])
    }
  }

  useEffect(() => {
    void refreshCameras()
  }, [])

  function handleCameraCapture(dataUrl: string) {
    setShowCamera(false)
    void sendMessage('What am I looking at? Identify it, then research it.', dataUrl)
  }

  const gestureHandlers = {
    onSwipe: (direction: 'left' | 'right') => setShowFullHistory(direction === 'left'),
    onFist: () => clearView(),
    onOpenPalm: () => startListeningRef.current(),
  }

  async function startListening() {
    if (listening || busy || confirmingRef.current) return
    // Barge-in: stop any ongoing speech when the user starts talking.
    streamSpeakerRef.current?.stop()
    stopFishAudio()
    window.speechSynthesis?.cancel?.()
    setSpeaking(false)
    await stopWakeWord().catch(() => {})
    setListening(true)
    setLiveTranscript('')
    dismissReply()
    try {
      let spoken: string

    try {
      spoken = await listenNativeLive(voiceLanguage, setLiveTranscript)
    } catch {
      spoken = await listenOnce(voiceLanguage)
    }
      setListening(false)
      setPermissions((current) => ({ ...current, microphone: 'granted' }))
      logActivity('Voice input', 'Speech recognised')
      refreshActivity()
      setInput(spoken)
      await sendMessage(spoken)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Voice input failed.'
      const voiceError: Message = {
        id: createId(),
        role: 'assistant',
        content: message,
      }
      setMessages((current) => [...current, voiceError])
      showReply(voiceError)
      scheduleReplyExpiry()
    } finally {
      setListening(false)
      setLiveTranscript('')
    }
  }

  startListeningRef.current = () => {
    void startListening()
  }

  async function enablePermission(name: PermissionName) {
    let status: PermissionStatus = 'unsupported'
    try {
      status = await requestDevicePermission(name)
    } catch {
      status = 'denied'
    }
    const refreshed = await checkPermission(name)
    if (refreshed === 'granted') status = 'granted'
    else if (refreshed === 'denied') status = 'denied'
    else if (refreshed === 'unsupported') status = 'unsupported'
    setPermissions((current) => ({ ...current, [name]: status }))
    logActivity('Permission request', `${name}: ${status}`)
    refreshActivity()
  }

  function clearChat() {
    setMessages([])
    localStorage.removeItem(CHAT_KEY)
    logActivity('Chat cleared')
    refreshActivity()
  }

  function clearActivities() {
    clearActivityLog()
    refreshActivity()
  }

  const ringState: RingState = listening ? 'listening' : speaking ? 'speaking' : busy ? 'thinking' : 'idle'
  const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant') ?? null
  const lastUser = [...messages].reverse().find(m => m.role === 'user') ?? null
  const stageMessage = lastAssistant && lastAssistant.id !== clearedId ? lastAssistant : null
  const hasStage = Boolean(stageMessage) || showCamera || showFullHistory

  // Android hardware back: the open panel closes first, and only a second
  // press on the main screen leaves the app. The native shell calls this.
  useEffect(() => {
    const handleBack = () => {
      if (showCamera) { setShowCamera(false); return true }
      if (showQuickActions) { setShowQuickActions(false); return true }
      if (showAttachments) { setShowAttachments(false); return true }
      if (selectedImage) { setSelectedImage(null); return true }
      if (selectedFiles.length) { setSelectedFiles([]); return true }
      if (showFullHistory) { setShowFullHistory(false); return true }
      if (showSettings) { setShowSettings(false); return true }
      if (showMenu) { setShowMenu(false); return true }
      if (showActivity) { setShowActivity(false); return true }
      if (showMemory) { setShowMemory(false); return true }
      if (showReminders) { setShowReminders(false); return true }
      if (showPermissions) { setShowPermissions(false); return true }
      return false
    }

    const shell = window as unknown as { __novaBack?: () => boolean }
    shell.__novaBack = handleBack
    return () => {
      delete shell.__novaBack
    }
  }, [
    showCamera,
    showQuickActions,
    showAttachments,
    selectedImage,
    selectedFiles,
    showFullHistory,
    showSettings,
    showMenu,
    showActivity,
    showMemory,
    showReminders,
    showPermissions,
  ])

  const extras = (message: Message) => (
    <>
    <MessageExtras
      cards={message.cards}
      files={message.files}
      drafts={message.drafts}
      actions={message.actions}
      draftStatus={draftStatus}
      actionStatus={actionStatus}
      onSend={draft => void resolveDraft(draft, 'send')}
      onCancel={draft => void resolveDraft(draft, 'cancel')}
      onRunAction={action => void resolveAction(action, 'run')}
      onCancelAction={action => void resolveAction(action, 'cancel')}
    />
    </>
  )

  return (
    <main className={`app rx-app ${hasStage ? 'rx-has-stage' : ''} ${tiny ? 'rx-tiny' : ''}`}>
      <header className="rx-header">
        <div className="rx-header-main">
          <span className={`rx-brand ${backendStatus}`} aria-hidden="true" />
          <h1 className="rx-brand-name">NOVA</h1>
          <button
            type="button"
            className={`rx-icon ${showMenu ? 'on' : ''}`}
            onClick={() => setShowMenu(value => !value)}
            aria-label="Open menu"
            aria-expanded={showMenu}
          >
            <span /><span /><span />
          </button>
        </div>
        <p className="rx-mode-note">In-app assistant · online AI and tools · internet required</p>
      </header>

      <InterruptedTasksPanel />

      {showMenu && (
        <>
          <div className="rx-scrim" onClick={() => setShowMenu(false)} aria-hidden="true" />
          <section className="menu-panel">
          <button onClick={() => { setShowActivity(true); setShowMenu(false) }}>
            Activity Log
          </button>
          <button onClick={() => {
            refreshMemories()
            setShowMemory(true)
            setShowMenu(false)
          }}>
            Memory ({memories.length})
          </button>
          <button onClick={() => { setShowReminders(true); setShowMenu(false) }}>
            Reminders
          </button>
          <button onClick={() => { setShowPhoneActionHistory(true); setShowMenu(false) }}>
            Phone Action History
          </button>
          <button onClick={() => { setShowPermissions(value => !value); setShowMenu(false) }}>
            Device Permissions
          </button>
          <button onClick={() => { clearChat(); setShowMenu(false) }}>
            Clear Chat
          </button>
          <button onClick={() => { setShowSettings(true); setShowMenu(false) }}>Settings</button>
          <span className="rx-menu-sep" aria-hidden="true" />
          <button onClick={() => { setShowFullHistory(value => !value); setShowMenu(false) }}>
            {showFullHistory ? 'Card view' : 'Full history'}
          </button>
          <button onClick={() => { setTiny(value => !value); setShowMenu(false) }}>
            {tiny ? 'Leave tiny mode' : 'Tiny mode'}
          </button>
          <button onClick={() => { clearView(); setShowMenu(false) }}>Clear view</button>
          <button onClick={() => { setShowCamera(value => !value); setShowMenu(false) }}>
            {showCamera ? 'Close camera' : 'Camera'}
          </button>
          {cameraDevices.length > 1 && (
            <label className="rx-menu-field">
              <span>Camera source</span>
              <select className="rx-select" value={cameraId} onChange={event => setCameraId(event.target.value)} aria-label="Camera source">
                <option value="">Default camera</option>
                {cameraDevices.map(device => (
                  <option key={device.id} value={device.id}>{device.label}</option>
                ))}
              </select>
            </label>
          )}
        </section>
        </>
      )}
      {showPhoneActionHistory && (
        <div className="nova-knowledge-shell">
          <div className="chat-heading">
            <h3>Phone action history</h3>
            <button className="panel-close" onClick={() => setShowPhoneActionHistory(false)}>×</button>
          </div>
          <PhoneActionHistoryPanel />
        </div>
      )}
      {showSettings && (
        <section className="settings-panel" role="dialog" aria-label="NOVA Settings">
          <div className="settings-heading">
            <div><h2>Settings</h2><p>Configure NOVA's on-device provider connections.</p></div>
            <button className="panel-close" onClick={() => setShowSettings(false)}>×</button>
          </div>
          <div className="settings-token">
            <label>Biometric lock</label>
            <p>Require strong biometrics or your Android device PIN to open NOVA. The lock is checked before the app interface is shown.</p>
            <button
              type="button"
              onClick={async () => {
                try {
                  const enabled = await isBiometricEnabled()
                  const next = !enabled
                  if (next) {
                    if (!(await isBiometricAvailable())) {
                      setInAppKeysMessage('Set up a fingerprint or secure screen lock in Android Settings first.')
                      return
                    }
                  }
                  // The native plugin performs authentication before changing the stored lock state.
                  await setBiometricEnabled(next)
                  setBiometricEnabledState(next)
                  setInAppKeysMessage(next ? 'App lock enabled.' : 'App lock disabled.')
                } catch {
                  setInAppKeysMessage('Could not update the app lock setting.')
                }
              }}
            >
              {biometricEnabledState ? 'Disable lock' : 'Enable lock'}
            </button>
          </div>
          <div className="settings-token">
            <label>Provider keys (NVIDIA, Groq (image fallback), Fish Audio and Tavily)</label>
            <p>Keys are encrypted at rest with an Android Keystore-backed key. NOVA briefly uses them in memory when calling the provider you select.</p>
            <input
              type="password"
              autoComplete="off"
              placeholder="NVIDIA API key (primary AI model)"
              value={inAppKeys.nvidia}
              onChange={event => {
                setInAppKeys(current => ({ ...current, nvidia: event.target.value }))
                setInAppKeysMessage('')
              }}
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="Groq API key (optional; image understanding)"
              value={inAppKeys.groq}
              onChange={event => {
                setInAppKeys(current => ({ ...current, groq: event.target.value }))
                setInAppKeysMessage('')
              }}
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="Fish Audio API key"
              value={inAppKeys.fish}
              onChange={event => {
                setInAppKeys(current => ({ ...current, fish: event.target.value }))
                setInAppKeysMessage('')
              }}
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="Fish Audio voice id (optional)"
              value={inAppKeys.voice}
              onChange={event => {
                setInAppKeys(current => ({ ...current, voice: event.target.value }))
                setInAppKeysMessage('')
              }}
            />

            <button
              type="button"
              disabled={fishTestBusy || !inAppKeys.fish.trim()}
              onClick={async () => {
                setFishTestBusy(true)
                setInAppKeysMessage('Testing Fish Audio: saving credentials and requesting a short sample…')
                try {
                  await setDeviceKeys(inAppKeys)
                  await speakWithFishAudio('Hello, this is NOVA. Your Fish Audio voice test is working.')
                  setInAppKeysMessage('Fish Audio test passed: audio was generated and playback completed.')
                } catch (error) {
                  const message = error instanceof Error ? error.message : 'Unknown voice error.'
                  setInAppKeysMessage(message === 'Speech stopped'
                    ? 'Voice test was stopped.'
                    : `Fish Audio test failed: ${message}`)
                } finally {
                  setFishTestBusy(false)
                }
              }}
            >
              {fishTestBusy ? 'Testing Fish Audio…' : 'Test Fish Audio voice'}
            </button>
            <label className="settings-inline-toggle">
              <input
                type="checkbox"
                checked={imageGenerationEnabled}
                onChange={event => {
                  const enabled = event.target.checked
                  setImageGenerationEnabled(enabled)
                  localStorage.setItem('nova-image-generation-enabled', enabled ? 'true' : 'false')
                  setInAppKeysMessage(enabled
                    ? 'NVIDIA image generation enabled. Image requests may incur provider charges.'
                    : 'NVIDIA image generation disabled.')
                }}
              />
              <span>Enable NVIDIA image generation (may incur charges)</span>
            </label>
            <p>Uses NVIDIA FLUX image generation with your saved NVIDIA key. The current NVIDIA model page lists no free endpoint; check your account pricing before enabling. Generation is off by default.</p>
            <input
              type="password"
              autoComplete="off"
              placeholder="Tavily search API key"
              value={inAppKeys.tavily}
              onChange={event => {
                setInAppKeys(current => ({ ...current, tavily: event.target.value }))
                setInAppKeysMessage('')
              }}
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await setDeviceKeys(inAppKeys)
                  setInAppKeysMessage('Keys encrypted and saved in Android Keystore-backed storage.')
                } catch {
                  setInAppKeysMessage('Could not save credentials securely. Nothing was saved in browser storage.')
                }
              }}
            >
              Save in-app keys
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!window.confirm('Delete all saved provider keys and voice ID from this device? You will need to enter them again to use those services.')) return
                try {
                  await clearDeviceKeys()
                  setInAppKeys({ groq: '', nvidia: '', fish: '', tavily: '', voice: '' })
                  setInAppKeysMessage('All saved provider credentials were deleted from this device.')
                  logActivity('Credentials deleted', 'All saved provider credentials removed from secure storage.')
                  refreshActivity()
                } catch {
                  setInAppKeysMessage('Could not delete credentials from secure storage.')
                }
              }}
            >
              Delete all saved keys
            </button>
            {inAppKeysMessage && <p role="status">{inAppKeysMessage}</p>}
          </div>

        </section>
      )}

      <section
        className="rx-stage"
        ref={stageRef}
        onScroll={event => {
          const stage = event.currentTarget
          if (showFullHistory) historyScrollTopRef.current = stage.scrollTop
          const scrolled = stage.scrollTop > 6
          if (scrolled === stageScrolledRef.current) return
          stageScrolledRef.current = scrolled
          stage.closest('.rx-app')?.classList.toggle('rx-scrolled', scrolled)
        }}
      >
        {showFullHistory ? (
          <div className="rx-history" ref={messagesContainerRef}>
            <div className="nova-chat-search">
              <span aria-hidden="true">⌕</span>
              <input
                type="search"
                value={chatSearch}
                onChange={event => setChatSearch(event.target.value)}
                placeholder="Search this conversation…"
                aria-label="Search conversation history"
              />
              {chatSearch && <button type="button" onClick={() => setChatSearch('')} aria-label="Clear conversation search">×</button>}
            </div>
            {messages.length === 0 && <div className="rx-empty">NO TRANSMISSIONS YET</div>}
            {messages.length > 0 && !messages.some(message => message.content.toLowerCase().includes(debouncedChatSearch.trim().toLowerCase())) && <div className="rx-empty">NO MATCHING MESSAGES</div>}
            {messages.filter(message => !debouncedChatSearch.trim() || message.content.toLowerCase().includes(debouncedChatSearch.trim().toLowerCase())).map(message => (
              <article className={`rx-msg ${message.role}`} key={message.id}>
                <div className="rx-msg-meta">{message.role === 'user' ? 'YOU' : 'NOVA'}</div>
                <div className="rx-md">
                  <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={{ img: ({ src, alt }) => <img src={src} alt={alt ?? ''} loading="lazy" decoding="async" /> }}>
                    {formatMarkdown(message.content)}
                  </ReactMarkdown>
                </div>
                {extras(message)}
              </article>
            ))}
          </div>
        ) : (
          <div className="rx-grid">
            {showCamera && (
              <CameraPanel
                onCapture={handleCameraCapture}
                onClose={() => setShowCamera(false)}
                gestureHandlers={gestureHandlers}
                deviceId={cameraId || undefined}
                onStream={() => void refreshCameras()}
              />
            )}
            {stageMessage && (
              <>
                <article className={`rx-card rx-response ${latestReply?.id === stageMessage.id && !replyFading ? 'rx-fresh' : ''}`}>
                  <header><i />NOVA // RESPONSE</header>
                  {lastUser && <p className="rx-query">{lastUser.content}</p>}
                  <div className="rx-md">
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={{ img: ({ src, alt }) => <img src={src} alt={alt ?? ''} loading="lazy" decoding="async" /> }}>
                      {formatMarkdown(stageMessage.content)}
                    </ReactMarkdown>
                  </div>
                </article>
                {extras(stageMessage)}
              </>
            )}
            {busy && (
              <article className="rx-card">
                <header><i />NOVA // {liveReply ? 'RESPONDING' : 'PROCESSING'}</header>
                {liveReply ? (
                  <div className="rx-md rx-live">
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={{ img: ({ src, alt }) => <img src={src} alt={alt ?? ''} loading="lazy" decoding="async" /> }}>
                      {formatMarkdown(liveReply)}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <div className="nova-loading-state" role="status" aria-live="polite">
                    <p>{agentProgress || 'Working on your request...'}</p>
                    <span className="nova-skeleton nova-skeleton-wide" aria-hidden="true" />
                    <span className="nova-skeleton nova-skeleton-medium" aria-hidden="true" />
                    <span className="nova-skeleton nova-skeleton-short" aria-hidden="true" />
                  </div>
                )}
                {agentProgressSteps.length > 0 && (
                  <AgentWorkflowMonitor steps={agentProgressSteps} busy={busy} responding={Boolean(liveReply)} />
                )}
                <button
                  type="button"
                  className="rx-stop-button"
                  onClick={() => requestController.current?.abort()}
                >
                  Stop
                </button>
              </article>
            )}
          </div>
        )}
      </section>

      <NovaRing
        state={ringState}
        caption={listening ? 'LISTENING' : speaking ? 'SPEAKING' : busy ? 'PROCESSING' : wakeWordActive ? 'SAY "HEY NOVA"' : 'TAP TO TALK'}
        small={hasStage}
        disabled={listening || busy}
        onActivate={() => void startListening()}
      />

      <div
        className="rx-statusbar"
        onTouchStart={event => {
          touchStartY.current = event.touches[0]?.clientY ?? 0
        }}
        onTouchEnd={event => {
          const endY = event.changedTouches[0]?.clientY ?? touchStartY.current
          const distance = touchStartY.current - endY
          if (distance > 40) setShowFullHistory(true)
          if (distance < -40) setShowFullHistory(false)
        }}
      >
        <div className="rx-sb-row rx-readout">
          <span>SYS {backendStatus === 'online' ? 'ONLINE' : backendStatus === 'offline' ? 'OFFLINE' : 'LINKING'}</span>
          <span>CLOUD</span>
          <span>WAKE {wakeWordActive ? 'READY' : 'OFF'}</span>
          {lastModel && <span className="rx-model">{lastModel}</span>}
        </div>
        <div className="rx-sb-row">
          <div className={`rx-level ${listening || speaking || busy ? 'live' : ''}`} aria-hidden="true">
            {Array.from({ length: 14 }, (_, index) => <i key={index} />)}
          </div>
          <button type="button" className={`rx-btn ${muted ? 'on' : ''}`} onClick={toggleMute}>
            {muted ? 'Unmute' : 'Mute'}
          </button>
          <span className="rx-transcript">
            {listening && liveTranscript ? liveTranscript : lastUser ? lastUser.content : 'AWAITING INPUT'}
          </span>
        </div>
      </div>

      <div className="rx-overlay">
      <section className="activity-panel" hidden={!showActivity}>
        <button className="activity-button" onClick={() => setShowActivity((value) => !value)}>
          {showActivity ? 'Hide activity' : 'Show activity'} ({activities.length})
        </button>
        {showActivity && (
          <div>
            <div className="chat-heading">
              <h3>Activity log</h3>
              <button className="clear-chat" onClick={clearActivities}>Clear log</button><button className="panel-close" onClick={() => setShowActivity(false)}>×</button>
            </div>
            {activities.length === 0 ? <p>No activity yet.</p> : activities.slice().reverse().slice(0, 20).map((item) => (
              <div className="activity-item" key={item.id}>
                <strong>{item.action}</strong>
                <span>{item.details}</span>
                <small>{new Date(item.timestamp).toLocaleString()}</small>
              </div>
            ))}
          </div>
        )}
      </section>

      <SentinelPanel />

      <section className="activity-panel" hidden={!showMemory}>
        <div className="chat-heading">
          <h3>Memory ({memories.length})</h3>
          <button className="panel-close" onClick={() => setShowMemory(false)}>×</button>
          <button
            className="clear-chat"
            onClick={() => {
              clearMemories()
              refreshMemories()
            }}
          >
            Clear all
          </button>
        </div>

        <div className="activity-item">
          <label htmlFor="nova-manual-memory">Add a memory yourself</label>
          <textarea
            id="nova-manual-memory"
            value={memoryDraft}
            maxLength={200}
            rows={2}
            placeholder="Example: I prefer concise explanations."
            onChange={event => { setMemoryDraft(event.target.value); setMemoryDraftError('') }}
          />
          <button
            className="clear-chat"
            disabled={!memoryDraft.trim()}
            onClick={() => {
              try {
                saveMemory(memoryDraft)
                setMemoryDraft('')
                setMemoryDraftError('')
                refreshMemories()
              } catch {
                setMemoryDraftError('This memory is empty, too long, duplicated, or appears to contain sensitive information.')
              }
            }}
          >
            Save memory on this device
          </button>
          {memoryDraftError && <small role="alert">{memoryDraftError}</small>}
          <small>Manual memories are saved locally on this device. They are not sent to the memory model and are not used for training.</small>
        </div>

        <div className="activity-item">
          <label htmlFor="nova-memory-search">Search saved memories</label>
          <input id="nova-memory-search" value={memorySearch} onChange={event => setMemorySearch(event.target.value)} placeholder="Search your memories" />
          <div>
            <button className="clear-chat" onClick={exportMemoryBackup} disabled={memories.length === 0}>Export backup</button>
            <button className="clear-chat" onClick={() => memoryImportInputRef.current?.click()}>Choose backup to import</button>
            <input ref={memoryImportInputRef} type="file" accept="application/json,.json" hidden onChange={event => { void previewMemoryBackup(event.target.files?.[0]); event.target.value = '' }} />
          </div>
          {memoryImportMessage && <p role="status">{memoryImportMessage}</p>}
          {memoryImportPreview && (
            <div>
              <strong>Import preview: {memoryImportPreview.length} validated entries</strong>
              {memoryImportPreview.slice(0, 5).map(item => <p key={item.id}>{item.content}</p>)}
              {memoryImportPreview.length > 5 && <small>And {memoryImportPreview.length - 5} more entries.</small>}
              <button className="clear-chat" onClick={confirmMemoryImport}>Confirm import</button>
              <button className="clear-chat" onClick={() => setMemoryImportPreview(null)}>Cancel</button>
            </div>
          )}
          <small>Imports are only saved after confirmation. Backup files are readable JSON and are not encrypted. Pinned memories are kept even after their expiry date until you unpin or delete them.</small>
        </div>


        {memories.length === 0 ? (
          <p>No saved memories yet.</p>
        ) : (
          (memorySearch.trim()
            ? rankMemoriesRelated(memories, memorySearch.trim(), memories.length)
            : memories
          ).map(memory => (
            <div className="activity-item" key={memory.id}>
              {editingMemoryId === memory.id ? (
                <>
                  <textarea
                    value={editingMemoryContent}
                    maxLength={200}
                    rows={2}
                    onChange={event => setEditingMemoryContent(event.target.value)}
                  />
                  <button
                    className="clear-chat"
                    onClick={() => {
                      try {
                        updateMemory(memory.id, editingMemoryContent)
                        setEditingMemoryId(null)
                        setEditingMemoryContent('')
                        setMemoryEditError('')
                        refreshMemories()
                      } catch {
                        setMemoryEditError('This edit is empty, too long, duplicated, or appears to contain sensitive information.')
                      }
                    }}
                  >
                    Save edit
                  </button>
                  <button className="clear-chat" onClick={() => { setEditingMemoryId(null); setEditingMemoryContent(''); setMemoryEditError('') }}>Cancel</button>
                  {memoryEditError && <small role="alert">{memoryEditError}</small>}
                </>
              ) : (
                <>
                  <span>{memory.content}</span>
                  <small>
                    {memory.pinned ? 'Pinned · ' : ''}
                    {memory.importance === 'important' ? 'Important · ' : ''}
                    {memory.expiresAt === null ? 'No expiry' : 'Expires ' + new Date(memory.expiresAt).toLocaleDateString()}
                  </small>
                  <div className="memory-controls">
                    <button
                      className="clear-chat"
                      onClick={() => {
                        updateMemorySettings(memory.id, { pinned: !memory.pinned })
                        refreshMemories()
                      }}
                    >
                      {memory.pinned ? 'Unpin' : 'Pin'}
                    </button>
                    <button
                      className="clear-chat"
                      onClick={() => {
                        updateMemorySettings(memory.id, { importance: memory.importance === 'important' ? 'normal' : 'important' })
                        refreshMemories()
                      }}
                    >
                      {memory.importance === 'important' ? 'Mark normal' : 'Mark important'}
                    </button>
                    <label>
                      <span>Expiry</span>
                      <select
                        key={memory.id + ':' + (memory.expiresAt ?? 'never')}
                        defaultValue=""
                        onChange={event => {
                          const days = Number(event.target.value)
                          updateMemorySettings(memory.id, {
                            expiresAt: days === 0 ? null : Date.now() + days * 24 * 60 * 60 * 1000
                          })
                          refreshMemories()
                        }}
                      >
                        <option value="" disabled>Set expiry</option>
                        <option value="0">Never</option>
                        <option value="7">7 days</option>
                        <option value="30">30 days</option>
                        <option value="90">90 days</option>
                      </select>
                    </label>
                  </div>
                  <button className="clear-chat" onClick={() => { setEditingMemoryId(memory.id); setEditingMemoryContent(memory.content); setMemoryEditError('') }}>Edit</button>
                  <button
                    className="clear-chat"
                    onClick={() => {
                      deleteMemory(memory.id)
                      refreshMemories()
                    }}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          ))
        )}
      </section>

      <section className="activity-panel" hidden={!showReminders}>
        <div className="chat-heading">
          <h3>Reminders ({reminders.length})</h3>
          <button className="panel-close" onClick={() => setShowReminders(false)}>×</button>
        </div>
        <div className="activity-item">
          <label htmlFor="nova-reminder-text">Reminder text</label>
          <input id="nova-reminder-text" value={reminderText} onChange={event => setReminderText(event.target.value)} placeholder="Drink water" />
          <label htmlFor="nova-reminder-time">When</label>
          <input id="nova-reminder-time" type="datetime-local" value={reminderTime} onChange={event => setReminderTime(event.target.value)} />
          <button
            className="clear-chat"
            disabled={reminderBusy || !reminderText.trim() || !reminderTime}
            onClick={async () => {
              const when = new Date(reminderTime).getTime()
              if (!Number.isFinite(when) || when <= Date.now()) {
                setReminderError('Choose a valid future date and time for this reminder.')
                setReminderNotice('')
                return
              }
              setReminderBusy(true)
              setReminderError('')
              setReminderNotice('')
              try {
                const scheduled = await scheduleReminderWithDelivery(reminderText.trim(), when, scheduleNativeReminder)
                setReminderNotice(scheduled.exact
                  ? 'Reminder scheduled. Android accepted exact alarm scheduling.'
                  : 'Reminder scheduled. Android may delay delivery because this alarm is inexact or exact-alarm access is unavailable.')
                setReminders(loadReminders())
                setReminderText('')
                setReminderTime('')
              } catch (error) {
                setReminderError(error instanceof Error ? error.message : 'Android could not schedule this reminder.')
              } finally {
                setReminderBusy(false)
              }
            }}
          >
            {reminderBusy ? 'Scheduling…' : 'Schedule'}
          </button>
        </div>
        <div className="activity-item">
          <strong>Follow-ups ({followUps.filter(item => item.status === 'open').length} open)</strong>
          <p>Tasks NOVA is scheduled to remind you about.</p>
          <small>
            {followUpOverview.overdue} overdue · {followUpOverview.due} due soon · {followUpOverview.upcoming} upcoming in 24 hours
          </small>
          {followUps.length === 0 ? <small>No follow-ups saved yet. Ask NOVA to remind you to check back on a task.</small> : followUps.map(item => {
            const priority = followUpPriorityById.get(item.id)
            const statusLabel = item.status === 'completed'
              ? 'Completed'
              : priority === 'overdue'
                ? 'Overdue'
                : priority === 'due'
                  ? 'Due soon'
                  : priority === 'upcoming'
                    ? 'Upcoming'
                    : 'Scheduled'
            return (
              <div className="activity-item" key={item.id}>
                <span>{item.title}</span>
                <small>{new Date(item.dueAt).toLocaleString()} · {statusLabel}</small>
                {item.context && <small>{item.context}</small>}
                {item.status === 'open' && <button className="clear-chat" onClick={() => {
                  completeFollowUp(item.id)
                  setFollowUps(listFollowUps())
                }}>Mark complete</button>}
                <button className="clear-chat" onClick={async () => {
                  setReminderError('')
                  setReminderNotice('')
                  try {
                    await cancelNativeReminder(getNativeReminderId(item.reminderId))
                    cancelLocalReminder(item.reminderId)
                    removeFollowUp(item.id)
                    setFollowUps(listFollowUps())
                    setReminders(loadReminders())
                    setReminderNotice('Follow-up and its reminder were removed.')
                  } catch (error) {
                    setReminderError(error instanceof Error
                      ? `Could not cancel the Android reminder. The follow-up was kept: ${error.message}`
                      : 'Could not cancel the Android reminder. The follow-up was kept.')
                  }
                }}>Remove</button>
              </div>
            )
          })}
        </div>
        {reminderError && <p className="error-message" role="alert">{reminderError}</p>}
        {reminderNotice && <p className="activity-item" role="status">{reminderNotice}</p>}
        {reminders.length === 0 ? (
          <p>No reminders yet.</p>
        ) : (
          reminders.map(reminder => (
            <div className="activity-item" key={reminder.id}>
              <span>{reminder.title}</span>
              <small>{new Date(reminder.when).toLocaleString()} {reminder.deliveryStatus === 'blocked' ? '· Notification blocked — enable notifications and reschedule' : reminder.deliveryStatus === 'unknown' ? '· Delivery unconfirmed — check notifications' : reminder.fired ? '· Delivered' : '· Scheduled'}</small>
              <button className="clear-chat" onClick={async () => {
                setReminderError('')
                setReminderNotice('')
                try {
                  await cancelNativeReminder(getNativeReminderId(reminder.id))
                  cancelLocalReminder(reminder.id)
                  setReminders(loadReminders())
                } catch (error) {
                  setReminderError(error instanceof Error ? error.message : 'Android could not cancel this reminder.')
                }
              }}>Delete</button>
            </div>
          ))
        )}
      </section>

      <section id="permissions" className="permission-panel" hidden={!showPermissions}>
        <div className="chat-heading">
  <h3 className="permission-title">Device permissions</h3>
  <button
    className="panel-close"
    onClick={() => setShowPermissions(false)}
  >
    ×
  </button>
</div>
        <p className="permission-intro">NOVA only accesses these features when you use them. You stay in control of each permission.</p>
        <button type="button" onClick={() => void refreshPermissions()}>Refresh status</button>
        <div className="permission-grid">
          {permissionNames.map((name) => {
            const details: Record<PermissionName, { icon: string; title: string; description: string }> = {
              microphone: { icon: '🎙️', title: 'Microphone', description: 'Voice conversations and speech input.' },
              camera: { icon: '📷', title: 'Camera', description: 'Capture images when you ask NOVA to use the camera.' },
              location: { icon: '📍', title: 'Location', description: 'Local weather, nearby places and location-based tasks.' },
              notifications: { icon: '🔔', title: 'Notifications', description: 'Reminders and important task updates.' },
            }
            const granted = permissions[name] === 'granted'
            return (
              <div className={`permission-item ${granted ? 'is-granted' : ''}`} key={name}>
                <div className="permission-card-heading">
                  <span className="permission-icon" aria-hidden="true">{details[name].icon}</span>
                  <span className="permission-name">{details[name].title}</span>
                </div>
                <p className="permission-description">{details[name].description}</p>
                <span className={granted ? 'status-granted' : 'status-other'}>
                  {granted ? 'Enabled' : permissions[name] === 'unsupported' ? 'Unavailable' : permissions[name] === 'denied' ? 'Blocked' : 'Not enabled'}
                </span>
                {!granted && permissions[name] !== 'unsupported' && (
                  <button onClick={() => enablePermission(name)}>
                    {permissions[name] === 'denied' ? 'Try again' : 'Enable'}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </section>

      </div>

      {showAttachments && <div className="attachment-menu"><button type="button" onClick={() => fileInputRef.current?.click()}>＋ Add any image or file</button></div>}
             <input ref={fileInputRef} type="file" multiple hidden onChange={handleFileSelect} />
      {selectedImage && (
        <div className="image-preview">
          <img src={selectedImage} alt="Selected image" />
          <button type="button" onClick={() => setSelectedImage(null)}>×</button>
        </div>
      )}
      {selectedFiles.length > 0 && (
        <div className="file-chip">
          {selectedFiles.map((f, i) => (
            <span key={i}>{f.name}</span>
          ))}
          <button type="button" onClick={() => setSelectedFiles([])}>×</button>
        </div>
      )}
      <form
        className="rx-composer"
        onSubmit={(event) => {
          event.preventDefault()
          void sendMessage()
        }}
      >
        <span className="rx-prompt">&gt;</span>
  <textarea

    value={listening && liveTranscript ? liveTranscript : input}
    rows={1}
    onKeyDown={(event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault()
        void sendMessage()
      }
    }}
    onChange={(event) => {
      setInput(event.target.value)
      const box = event.currentTarget
      box.style.height = 'auto'
      box.style.height = `${Math.min(box.scrollHeight, 140)}px`
    }}
    placeholder="Message NOVA..."
    aria-label="Message NOVA"
  />
        <button type="button" className="rx-btn" onClick={() => setShowAttachments(value => !value)}>
          File
        </button>
        <button
          type="button"
          className="rx-btn"
          onClick={() => setVoiceLanguage(current => current === 'en-IN' ? 'ml-IN' : 'en-IN')}
          disabled={listening || busy}
          aria-label="Change voice input language"
        >
          {voiceLanguage === 'en-IN' ? 'EN' : 'ML'}
        </button>
        <button type="button" className={`rx-btn ${listening ? 'on' : ''}`} onClick={startListening} disabled={listening || busy}>
          {listening ? 'Listening' : speaking ? 'Speaking' : busy ? 'Thinking' : 'Mic'}
        </button>
        <button
          type="button"
          className="rx-btn send"
          onClick={() => void sendMessage()}
          disabled={isReadingAttachments || (!input.trim() && !selectedImage && !selectedFiles.length)}
        >
          {isReadingAttachments ? 'Reading files…' : busy ? '...' : 'Send'}
        </button>
      </form>
      {!showCamera && !showSettings && !appLocked && (
        <>
          {showQuickActions && (
            <div className="nova-quick-actions" role="group" aria-label="Quick actions">
              <button type="button" onClick={() => { setShowQuickActions(false); startListeningRef.current() }}>🎙️ <span>Voice</span></button>
              <button type="button" onClick={() => { setShowQuickActions(false); setShowAttachments(true); fileInputRef.current?.click() }}>📎 <span>Attach file</span></button>
              <button type="button" onClick={() => { setShowQuickActions(false); setShowCamera(true) }}>📷 <span>Camera</span></button>
              <button type="button" onClick={() => { setShowQuickActions(false); clearChat() }}>＋ <span>New chat</span></button>
            </div>
          )}
          <nav className="nova-bottom-nav" aria-label="Main navigation">
            <button type="button" className={!showFullHistory && !showReminders && !showMenu ? 'active' : ''} aria-current={!showFullHistory && !showReminders && !showMenu ? 'page' : undefined} onClick={() => { setShowFullHistory(false); setShowReminders(false); setShowMenu(false); setShowQuickActions(false); setShowActivity(false); setShowMemory(false); setShowPermissions(false) }}>
              <span aria-hidden="true">⌂</span><small>Home</small>
            </button>
            <button type="button" className={showFullHistory ? 'active' : ''} aria-current={showFullHistory ? 'page' : undefined} onClick={() => { setShowFullHistory(true); setShowReminders(false); setShowQuickActions(false); setShowMenu(false) }}>
              <span aria-hidden="true">▤</span><small>Chats</small>
            </button>
            <button type="button" className="nova-nav-primary" aria-expanded={showQuickActions} aria-label="Open quick actions" onClick={() => setShowQuickActions(value => !value)}>
              <span aria-hidden="true">＋</span><small>Actions</small>
            </button>
            <button type="button" className={showReminders ? 'active' : ''} aria-current={showReminders ? 'page' : undefined} onClick={() => { setShowReminders(true); setShowFullHistory(false); setShowQuickActions(false); setShowMenu(false) }}>
              <span aria-hidden="true">◷</span><small>Tasks</small>
            </button>
            <button type="button" className={showMenu ? 'active' : ''} aria-current={showMenu ? 'page' : undefined} onClick={() => { setShowMenu(value => !value); setShowQuickActions(false) }}>
              <span aria-hidden="true">•••</span><small>More</small>
            </button>
          </nav>
        </>
      )}
      {(!securityReady || appLocked) && (
        <div className="rx-scrim rx-security-gate" style={{ zIndex: 9999 }}>
          <section className="activity-panel security-gate-panel">
            <h3>{!securityReady ? 'Checking security…' : securityCheckError ? 'Security check failed' : 'NOVA is locked'}</h3>
            <p>{!securityReady ? 'Please wait while NOVA checks the device lock setting.' : securityCheckError || 'Use your fingerprint or device PIN to unlock.'}</p>
            {securityReady && securityCheckError ? (
              <button className="clear-chat" onClick={() => void verifySecuritySettings()}>
                Retry security check
              </button>
            ) : securityReady && (
              <button className="clear-chat" onClick={() => void biometricAuthenticate('NOVA', 'Unlock NOVA').then(ok => { if (ok) setAppLocked(false) })}>
                Unlock
              </button>
            )}
          </section>
        </div>
      )}
    </main>
  )
}
