import { createId } from './core/createId'
import { apiFetch, getApiToken, setApiToken, getApiBaseUrl, setApiBaseUrl } from './services/api'
import { discoverLocalServers } from './services/networkDiscovery'
import { chatOfflineAI, getOfflineAIStatus, importOfflineModel, loadOfflineModel, unloadOfflineModel, type NativeOfflineStatus, type OfflineMessage } from './services/offlineAI'
import { resolveVYRAPlan, shouldFallbackToOffline, type AIMode } from './core/vyraRouter'
import { saveOmniRouteSecret, activateOmniRoute } from './services/secureStorage'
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
import MessageExtras from './components/MessageExtras'
import CameraPanel from './components/CameraPanel'
import NovaRing, { type RingState } from './components/NovaRing'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { useEffect, useRef, useState } from 'react'
import { listenOnce, listenNativeLive } from './services/voiceService'
import {
  addWakeWordListener,
  addWakeWordErrorListener,
  startWakeWord,
  stopWakeWord,
  isWakeWordSupported,
} from './services/wakeWordService'
import { speakText } from './services/speechService'
import { speakWithFishAudio, stopFishAudio } from './services/fishAudioService'
import {
  checkPermission,
  requestMicrophone,
  requestCamera,
  requestLocation,
  requestNotifications,
  type PermissionName,
  type PermissionStatus,
} from './core/permissionManager'
import {
  getMemories,
  saveMemory,
  updateMemory,
  deleteMemory,
  clearMemories,
  isMemoryEnabled,
  setMemoryEnabled,
  isSafeMemoryContent,
  type MemoryItem,
} from './core/memoryManager'
import {
  getActivityLog,
  logActivity,
  clearActivityLog,
  type ActivityEvent,
} from './core/activityLogger'

type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  cards?: AgentCard[]
  files?: AgentFile[]
  drafts?: AgentDraft[]
  actions?: AgentAction[]
}

type DiscoveredServer = {
  name: string
  host: string
  httpsPort: number
  url: string
}

const CHAT_KEY = 'nova-chat'
// The old client-side keyword search. Agent mode now lets NOVA decide when to search.
const LEGACY_PRESEARCH: boolean = false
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
    return Array.isArray(saved)
      ? saved.filter((message: any) =>
          message &&
          typeof message.id === 'string' &&
          ['user', 'assistant'].includes(message.role) &&
          typeof message.content === 'string' &&
          message.content.length <= 4000
        ).slice(-30)
      : []
  } catch {
    return []
  }
}

const formatMarkdown = (content: string) =>
  content.replace(/<br\s*\/?\s*>/gi, "  \n").replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => "\n$$\n" + math + "\n$$\n").replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => "$" + math + "$")

export default function App() {
    const requestId = useRef(0)
  const requestController = useRef<AbortController | null>(null)
  const activeTaskId = useRef<string | null>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const [messages, setMessages] = useState<Message[]>(loadMessages)
  const [latestReply, setLatestReply] = useState<Message | null>(null)
  const [replyFading, setReplyFading] = useState(false)
  const replyHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const replyFadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [agentProgress, setAgentProgress] = useState('')
  const [listening, setListening] = useState(false)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const [wakeWordActive, setWakeWordActive] = useState(false)
  const [showFullHistory, setShowFullHistory] = useState(false)
  const touchStartY = useRef(0)
  const startListeningRef = useRef<() => void>(() => {})
  const wakeRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wakeRetryCount = useRef(0)

  const [voiceLanguage, setVoiceLanguage] = useState<'en-IN' | 'ml-IN'>(() =>
    localStorage.getItem('nova-voice-language') === 'ml-IN' ? 'ml-IN' : 'en-IN'
  )
  const [showActivity, setShowActivity] = useState(false)
  const [showMemory, setShowMemory] = useState(false)
  const [memories, setMemories] = useState<MemoryItem[]>(getMemories)
  const [memoryEnabled, setMemoryEnabledState] = useState(isMemoryEnabled)
  const [showMenu, setShowMenu] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showCamera, setShowCamera] = useState(false)
  const [draftStatus, setDraftStatus] = useState<Record<string, string>>({})
  const [tokenInput, setTokenInput] = useState<string>(getApiToken)
  const [tokenSaved, setTokenSaved] = useState(false)
  const [apiBaseInput, setApiBaseInput] = useState(getApiBaseUrl)
  const [apiBaseMessage, setApiBaseMessage] = useState('')
  const [discoveredServers, setDiscoveredServers] = useState<DiscoveredServer[]>([])
  const [discoveryBusy, setDiscoveryBusy] = useState(false)
  const [discoveryMessage, setDiscoveryMessage] = useState('')
  const [omniRouteKeyInput, setOmniRouteKeyInput] = useState('')
  const [omniRouteMessage, setOmniRouteMessage] = useState('')
  const [godModeStatus, setGodModeStatus] = useState<{ active: boolean; expiresAt: number | null; remainingMs: number } | null>(null)
  const [godModeChallenge, setGodModeChallenge] = useState('')
  const [godModeConfirmation, setGodModeConfirmation] = useState('')
  const [godModeMessage, setGodModeMessage] = useState('')

  const confirmingRef = useRef(false)
  const [actionStatus, setActionStatus] = useState<Record<string, string>>({})
  const [googleStatus, setGoogleStatus] = useState<{ configured: boolean; connected: boolean } | null>(null)
  const [googleMessage, setGoogleMessage] = useState('')
  const [muted, setMuted] = useState(false)
  const mutedRef = useRef(false)
  const [tiny, setTiny] = useState(false)
  const [clearedId, setClearedId] = useState<string | null>(null)
  const [lastModel, setLastModel] = useState('')
  const [cameraDevices, setCameraDevices] = useState<{ id: string; label: string }[]>([])
  const [cameraId, setCameraId] = useState('')
  const [showAttachments, setShowAttachments] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [selectedImage, setSelectedImage] = useState<string | null>(null)
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [showPermissions, setShowPermissions] = useState(false)
  const [activities, setActivities] = useState<ActivityEvent[]>(getActivityLog)
  const [backendStatus, setBackendStatus] = useState<'checking' | 'online' | 'offline'>('checking')
  const [aiMode, setAiMode] = useState<AIMode>(() => {
    try {
      const saved = localStorage.getItem('nova-ai-mode')
      return saved === 'online' || saved === 'offline' ? saved : 'auto'
    } catch { return 'auto' }
  })
  const [offlineStatus, setOfflineStatus] = useState<NativeOfflineStatus | null>(null)
  const [offlineBusy, setOfflineBusy] = useState(false)
  const [offlineMessage, setOfflineMessage] = useState('')
  const [appForeground, setAppForeground] = useState(() => document.visibilityState === 'visible')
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
    const handleVisibility = () => {
      const visible = document.visibilityState === 'visible'
      setAppForeground(visible)
      if (visible) window.dispatchEvent(new Event('online'))
    }

    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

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

  useEffect(() => {
    let active = true
    let detectedHandle: { remove: () => Promise<void> } | null = null
    let errorHandle: { remove: () => Promise<void> } | null = null

    void addWakeWordListener(() => {
      if (active) startListeningRef.current()
    }).then(handle => {
      detectedHandle = handle
      if (!active) void handle?.remove()
    }).catch(error => {
      console.warn('Wake-word listener unavailable:', error)
    })

    void addWakeWordErrorListener(event => {
      if (active) {
        setWakeWordActive(false)
        console.warn('Wake-word engine:', event.message)
        if (wakeRetryTimer.current) clearTimeout(wakeRetryTimer.current)
        wakeRetryTimer.current = setTimeout(() => {
          wakeRetryTimer.current = null
          if (active) void startWakeWord().then(started => {
            if (active) setWakeWordActive(started)
          }).catch(error => {
            if (active) console.warn('Wake-word recovery failed:', error)
          })
        }, 3000)
      }
    }).then(handle => {
      errorHandle = handle
      if (!active) void handle?.remove()
    }).catch(() => {})

    return () => {
      active = false
      void detectedHandle?.remove()
      void errorHandle?.remove()
      void stopWakeWord()
    }
  }, [])

  useEffect(() => {
    let active = true

    if (!isWakeWordSupported()) {
      setWakeWordActive(false)
      return
    }

    if (!appForeground || busy || listening || speaking) {
      if (wakeRetryTimer.current) {
        clearTimeout(wakeRetryTimer.current)
        wakeRetryTimer.current = null
      }
      wakeRetryCount.current = 0
      void stopWakeWord().then(() => {
        if (active) setWakeWordActive(false)
      }).catch(() => setWakeWordActive(false))
    } else {
      const attemptStart = () => {
        void startWakeWord().then(started => {
          if (!active) return
          setWakeWordActive(started)
          if (started) {
            wakeRetryCount.current = 0
            return
          }
          scheduleRetry()
        }).catch(error => {
          if (!active) return
          setWakeWordActive(false)
          console.warn('Wake-word startup unavailable:', error)
          scheduleRetry()
        })
      }

      const scheduleRetry = () => {
        if (!active || wakeRetryTimer.current || wakeRetryCount.current >= 5) return
        wakeRetryCount.current += 1
        wakeRetryTimer.current = setTimeout(() => {
          wakeRetryTimer.current = null
          attemptStart()
        }, 3000)
      }

      attemptStart()
    }

    return () => {
      active = false
      if (wakeRetryTimer.current) {
        clearTimeout(wakeRetryTimer.current)
        wakeRetryTimer.current = null
      }
    }
  }, [appForeground, busy, listening, speaking])

  useEffect(() => {
    localStorage.setItem('nova-voice-language', voiceLanguage)
  }, [voiceLanguage])

  useEffect(() => {
    localStorage.setItem(
      CHAT_KEY,
      JSON.stringify(
        messages.map(m => ({ id: m.id, role: m.role, content: m.content, cards: m.cards, files: m.files }))
      )
    )
    const container = messagesContainerRef.current
    if (container) container.scrollTop = container.scrollHeight
  }, [messages])

  useEffect(() => {
    let active = true
    Promise.all(
      permissionNames.map(async (name) => [name, await checkPermission(name)] as const),
    ).then((items) => {
      if (!active) return
      setPermissions((current) => {
        const next = { ...current }
        items.forEach(([name, status]) => { next[name] = status })
        return next
      })
    })
    return () => { active = false }
  }, [])

  function handleFileSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || [])
    if (!files.length) return

    const documents: File[] = []
    const supported = [
      'pdf', 'docx', 'xlsx', 'pptx', 'zip', 'txt', 'md',
      'csv', 'json', 'xml', 'html', 'css', 'js', 'mjs',
      'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'kt',
      'c', 'cpp', 'h', 'hpp', 'go', 'rs', 'php', 'sql',
      'sh', 'yaml', 'yml', 'toml', 'log'
    ]

    for (const file of files) {
      if (file.type.startsWith('image/')) {
        if (file.size > 5 * 1024 * 1024) {
          alert(`${file.name}: image must be smaller than 5 MB.`)
          continue
        }

        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setSelectedImage(reader.result)
          }
        }
        reader.readAsDataURL(file)
        continue
      }

      const ext = file.name.split('.').pop()?.toLowerCase() || ''
      if (!supported.includes(ext)) {
        alert(`${file.name}: unsupported file type.`)
        continue
      }

      if (file.size > 15 * 1024 * 1024) {
        alert(`${file.name}: maximum file size is 15 MB.`)
        continue
      }

      documents.push(file)
    }

    if (documents.length) {
      setSelectedFiles(current => {
        const combined = [...current, ...documents]
        if (combined.length > 5) {
          alert('You can attach up to five documents.')
        }
        return combined.slice(0, 5)
      })
    }

    setShowAttachments(false)
    event.target.value = ''
  }

  function refreshActivity() {
    setActivities(getActivityLog())
  }

  function refreshMemories() {
    setMemories(getMemories())
  }

  function canExtractMemory(text: string): boolean {
    return text.trim().length >= 20 && text.length <= 1000 && isSafeMemoryContent(text)
  }
  function needsWebSearch(text: string): boolean {
    const value = text.toLowerCase()

    const explicitSearch =
      /\b(search(?: online| the web)?|google|look up|find online|browse|internet|web access|up.to.date|real.time|live information)\b/i.test(value) ||
      /തിരഞ്ഞ്|തിരയൂ|ഓൺലൈനിൽ നോക്ക|ഇന്റർനെറ്റിൽ നോക്ക/i.test(value) ||
      /\b(search cheyy|google cheyy|online nokk|internetil nokk)\w*/i.test(value)

    const currentTopics =
      /\b(latest|current|news|headlines|forecast|temperature|price|cost|ott|release date|streaming|schedule|score|recent|updates?|traffic|exchange rate|stock price|election results|live data)\b/i.test(value) ||
      /വാർത്ത|കാലാവസ്ഥ|താപനില|വില|വിനിമയ നിരക്ക്|തിരഞ്ഞെടുപ്പ് ഫലം|ഒടിടി|റിലീസ്/i.test(value) ||
      /\b(innathe news|puthiya news|ippozhathe|innathe vila|latest news|current news)\b/i.test(value)

    const timeSensitive =
      /\b(today|tonight|tomorrow|now|currently|this week|this month|2026|innu|nale|ippo|puthiya)\b/i.test(value) ||
      /ഇന്ന്|നാളെ|ഇപ്പോൾ|പുതിയ|ഇപ്പോഴത്തെ/i.test(value)

    return explicitSearch || currentTopics ||
      (timeSensitive && /\b(who|what|when|where|how much|എന്ത്|ആര്|ആരാണ്|എപ്പോൾ|എവിടെ)\b/i.test(value))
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

  async function stopCurrentTask() {
    const taskId = activeTaskId.current
    if (taskId) {
      try {
        await apiFetch(
          `/api/agent/tasks/${encodeURIComponent(taskId)}/cancel`,
          { method: 'POST' },
          8000
        )
      } catch {
        // The local request is still stopped even if the server is unreachable.
      }
    }

    requestController.current?.abort()
    requestController.current = null
    activeTaskId.current = null
    requestId.current++
    stopFishAudio()
    window.speechSynthesis?.cancel?.()
    setSpeaking(false)
    setBusy(false)
    setAgentProgress('Task stopped.')
    logActivity('Task stopped', taskId ? 'Cancellation requested from NOVA.' : 'Request cancelled before task ID was received.')
    refreshActivity()
  }

  async function sendMessage(text = input, imageOverride?: string) {
    if (busy) return
    const content = text.trim()
    const imageToSend = imageOverride ?? selectedImage
    const filesToSend = [...selectedFiles]
    let vyraPlan = resolveVYRAPlan({ mode: aiMode, backendStatus, hasAttachments: Boolean(imageToSend || filesToSend.length) })
    if (!content && !imageToSend && !filesToSend.length) return
    dismissReply()
    void stopWakeWord()
    requestController.current?.abort()
    const currentRequest = ++requestId.current
    const controller = new AbortController()
    requestController.current = controller
    stopFishAudio()
window.speechSynthesis?.cancel?.()

    const userMessage: Message = {
      id: createId(),
      role: 'user',
      content: content || (filesToSend.length ? 'Please inspect the attached file(s).' : 'Please describe this image.'),
    }
    const nextMessages = [...messages, userMessage].slice(-30)
    setMessages(nextMessages)
    setInput('')
    setSelectedImage(null)
    setBusy(true)
    logActivity('Message sent', content.slice(0, 80))
    refreshActivity()

    try {
      if (aiMode === 'auto' && backendStatus === 'checking') {
        try {
          const statusResponse = await apiFetch('/api/status', { method: 'GET', cache: 'no-store' }, 5000)
          const statusPayload = statusResponse.ok ? await statusResponse.json() : null
          const resolvedStatus = statusPayload?.online ? 'online' : 'offline'
          setBackendStatus(resolvedStatus)
          vyraPlan = resolveVYRAPlan({ mode: 'auto', backendStatus: resolvedStatus, hasAttachments: Boolean(imageToSend || filesToSend.length) })
        } catch {
          setBackendStatus('offline')
          vyraPlan = resolveVYRAPlan({ mode: 'auto', backendStatus: 'offline', hasAttachments: Boolean(imageToSend || filesToSend.length) })
        }
      }

      if (vyraPlan.engine === 'blocked') throw new Error(vyraPlan.reason)
      if (vyraPlan.engine === 'offline') {
        const localResult = await generateOfflineResponse(nextMessages, controller.signal)
        if (currentRequest !== requestId.current) return
        await publishOfflineResponse(localResult)
        return
      }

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

      let attachmentIds: string[] = []

      if (filesToSend.length) {
        const uploadForm = new FormData()
        filesToSend.forEach(file => uploadForm.append('files', file, file.name))

        const uploadResponse = await apiFetch('/api/files/upload', {
          signal: controller.signal,
          method: 'POST',
          body: uploadForm
        }, 90000)

        const uploadPayload = await uploadResponse.json()
        if (!uploadResponse.ok || !Array.isArray(uploadPayload.files)) {
          throw new Error(uploadPayload.error || 'File upload failed.')
        }

        attachmentIds = uploadPayload.files
          .filter((file: any) => typeof file.id === 'string')
          .map((file: any) => file.id)

        if (attachmentIds.length !== filesToSend.length) {
          throw new Error('NOVA could not verify every uploaded file.')
        }

        setSelectedFiles([])
      }

      const startResponse = await apiFetch('/api/agent', {
        signal: controller.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attachmentIds,
          memories: getMemories().map(memory => memory.content),
          webResults,
          webSearchStatus,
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
        throw new Error(startPayload.error || 'NOVA could not start the task.')
      }

      if (typeof startPayload.taskId !== 'string') {
        throw new Error('NOVA did not return a task ID.')
      }

      const taskId = startPayload.taskId
      activeTaskId.current = taskId
      const deadline = Date.now() + 25 * 60 * 1000
      let data: any = null

      while (!data) {
        if (controller.signal.aborted) {
          throw new DOMException('Request cancelled', 'AbortError')
        }

        if (Date.now() > deadline) {
          throw new Error('This task took too long. Please try again.')
        }

        await new Promise(resolve => setTimeout(resolve, 1500))

        const statusResponse = await apiFetch(
          `/api/agent/tasks/${encodeURIComponent(taskId)}`,
          { signal: controller.signal },
          20000
        )

        const statusPayload = await statusResponse.json()

        if (!statusResponse.ok) {
          throw new Error(statusPayload.error || 'Could not retrieve task progress.')
        }

        const progress = Array.isArray(statusPayload.progress)
          ? statusPayload.progress
          : []

        const latestProgress = progress[progress.length - 1]

        if (typeof latestProgress?.message === 'string') {
          setAgentProgress(latestProgress.message)
        }

        if (statusPayload.status === 'failed') {
          const failure = new Error(statusPayload.error || 'NOVA could not complete the task.') as Error & { code?: string }
          failure.code = statusPayload.errorCode
          throw failure
        }

        if (statusPayload.status === 'cancelled') {
          throw new DOMException('Task cancelled', 'AbortError')
        }

        if (statusPayload.status === 'completed') {
          data = statusPayload.result
          if (!data || typeof data.reply !== 'string') {
            throw new Error('NOVA returned an invalid task result.')
          }
        }
      }

      if (currentRequest !== requestId.current) return
      if (typeof data.reply !== 'string') {
        throw new Error(data.error || 'NOVA could not reply.')
      }

      setLastModel(typeof data.model === 'string' ? data.model : '')

      const assistantMessage: Message = {
        id: createId(),
        role: 'assistant',
        content: data.reply,
        cards: Array.isArray(data.cards) && data.cards.length ? data.cards : undefined,
        files: Array.isArray(data.files) && data.files.length ? data.files : undefined,
        drafts: Array.isArray(data.drafts) && data.drafts.length ? data.drafts : undefined,
        actions: Array.isArray(data.actions) && data.actions.length ? data.actions : undefined,
      }
      setMessages((current) => [...current, assistantMessage].slice(-40))
      showReply(assistantMessage)
      setBusy(false)
            logActivity(
        'NOVA replied',
        `Model: ${data.model || 'Unknown'} | ${data.reply.slice(0, 80)}`
      )
      refreshActivity()

            if (memoryEnabled && !imageToSend && canExtractMemory(content)) {
        void apiFetch('/api/memory/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: nextMessages
              .filter(message => message.role === 'user')
              .map(message => message.content)
              .filter(canExtractMemory)
              .slice(-5),

            existingMemories: getMemories()
              .slice(-30)
              .map(({ id, content }) => ({ id, content })),
          }),
        })
          .then(response => response.ok ? response.json() : null)
          .then(result => {
            if (!Array.isArray(result?.actions)) return

            result.actions.forEach((action: any) => {
              try {
                if (action.type === 'add' && typeof action.content === 'string') {
                  saveMemory(action.content)
                }

                if (
                  action.type === 'update' &&
                  typeof action.id === 'string' &&
                  typeof action.content === 'string'
                ) {
                  updateMemory(action.id, action.content)
                }
              } catch (error) {
                console.warn('Memory action skipped:', error)
              }
            })

            refreshMemories()
          })
          .catch(() => {})
            }

      try {
        if (!mutedRef.current) {
          setSpeaking(true)
          await speakWithFishAudio(cleanSpeechText(data.reply))
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return

        try {
          await speakText(cleanSpeechText(data.reply))
        } catch (speechError) {
          console.warn('Voice output unavailable:', speechError)
        }
      } finally {
        if (currentRequest === requestId.current) {
          setSpeaking(false)
          scheduleReplyExpiry()
        }
      }

      // NOVA never sends anything on her own: she reads the draft and waits for a clear spoken yes.
      if (currentRequest === requestId.current && assistantMessage.drafts?.length) {
        await confirmDraftsByVoice(assistantMessage.drafts)
      }

      // Phone actions (alarm, timer, calendar, open app, dialer) also wait for a spoken yes.
      if (currentRequest === requestId.current && assistantMessage.actions?.length) {
        await confirmActionsByVoice(assistantMessage.actions)
      }
    } catch (error) {
      if (controller.signal.aborted || currentRequest !== requestId.current) return

      let message = error instanceof Error ? error.message : 'Something went wrong.'
      const errorCode = (error as Error & { code?: string }).code
      const canFallback = shouldFallbackToOffline({
        mode: aiMode,
        hasAttachments: Boolean(imageToSend || filesToSend.length),
        errorCode,
        errorMessage: message
      })
      if (canFallback && !controller.signal.aborted) {
        try {
          const localResult = await generateOfflineResponse(nextMessages, controller.signal)
          if (currentRequest !== requestId.current) return
          if (/failed to fetch|network request failed|load failed|backend unavailable|timeout/i.test(message)) {
            setBackendStatus('offline')
          }
          await publishOfflineResponse(localResult)
          return
        } catch (fallbackError) {
          const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : 'Dhīr fallback failed.'
          message += `\n\nOffline fallback unavailable: ${fallbackMessage}`
        }
      }
      const errorReply: Message = {
        id: createId(),
        role: 'assistant',
        content: `Sorry, ${message}`,
      }
      setMessages((current) => [...current, errorReply])
      showReply(errorReply)
      scheduleReplyExpiry()
    } finally {
  if (currentRequest === requestId.current) {
    setBusy(false)
    setAgentProgress('')
    requestController.current = null
    activeTaskId.current = null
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
          const verdict = classifyAnswer(heard)
          if (verdict === 'yes') {
            await speakNow(await resolveDraft(draft, 'send'))
            break
          }
          if (verdict === 'no') {
            await speakNow(await resolveDraft(draft, 'cancel'))
            break
          }
          if (verdict === 'edit') {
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

    if (action.kind.startsWith('windows_')) {
      setActionStatus(current => ({ ...current, [action.id]: 'Waiting for the paired Windows PC...' }))
      try {
        const response = await apiFetch('/api/windows/approve-action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: action.id }),
        })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(payload.error || 'Windows action was not completed.')
        const text = `Completed on ${payload.deviceName || 'Windows PC'}.`
        setActionStatus(current => ({ ...current, [action.id]: text }))
        return text
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Windows action failed.'
        setActionStatus(current => ({ ...current, [action.id]: `Not completed: ${message}` }))
        return `It was not completed. ${message}`
      }
    }

    const result = await runPhoneAction(action)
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
        if (action.kind.startsWith('windows_')) {
          await speakNow('A Windows action is ready. Please review the full path and content on screen, then tap Approve and do it. I will not run it from voice alone.')
          continue
        }
        const { verdict, heard } = await askVoiceVerdict(`${action.summary}. Shall I do it?`)
        if (verdict === 'yes') {
          await speakNow(await resolveAction(action, 'run'))
        } else if (verdict === 'no') {
          await speakNow(await resolveAction(action, 'cancel'))
        } else if (verdict === 'edit') {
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

  async function generateOfflineResponse(conversation: Message[], signal: AbortSignal) {
    const localStatus = await getOfflineAIStatus()
    setOfflineStatus(localStatus)
    if (!localStatus.nativeLibraryLoaded) {
      throw new Error('The native Dhīr engine is not available. Use the NOVA Android APK.')
    }
    if (!localStatus.modelLoaded) {
      throw new Error('Dhīr is not loaded. Open Settings, import your GGUF model, then tap Load Dhīr.')
    }

    setAgentProgress('Dhīr is thinking locally on this phone...')
    const savedMemories = getMemories().slice(-8).map(memory => memory.content).join('\n')
    const localMessages: OfflineMessage[] = [
      {
        role: 'system',
        content: `You are NOVA, a helpful assistant running fully offline on the user's Android phone. Answer in the user's language, including Malayalam or Manglish when appropriate. Be honest about limits: you cannot browse the web, access live information, inspect images or files, or execute remote tasks in offline mode. Do not invent current facts. Keep answers clear and concise.${savedMemories ? `\n\nRelevant saved memories:\n${savedMemories}` : ''}`
      },
      ...conversation.slice(-8).map(message => ({
        role: message.role,
        content: message.content.slice(0, 1500)
      }))
    ]
    return chatOfflineAI(localMessages, signal)
  }

  async function publishOfflineResponse(result: { reply: string; model: string }) {
    setLastModel(result.model)
    const assistantMessage: Message = {
      id: createId(),
      role: 'assistant',
      content: result.reply
    }
    setMessages(current => [...current, assistantMessage].slice(-40))
    showReply(assistantMessage)
    logActivity('NOVA replied offline', `Model: ${result.model} | ${result.reply.slice(0, 80)}`)
    refreshActivity()

    if (!mutedRef.current) {
      setSpeaking(true)
      try {
        await speakText(cleanSpeechText(result.reply))
      } catch (speechError) {
        console.warn('Offline voice output unavailable:', speechError)
      } finally {
        setSpeaking(false)
      }
    }
    scheduleReplyExpiry()
  }

  function updateAIMode(mode: AIMode) {
    setAiMode(mode)
    try { localStorage.setItem('nova-ai-mode', mode) } catch {}
  }

  async function refreshOfflineStatus() {
    try {
      const status = await getOfflineAIStatus()
      setOfflineStatus(status)
      return status
    } catch (error) {
      setOfflineMessage(error instanceof Error ? error.message : 'Could not read offline engine status.')
      return null
    }
  }

  async function importDhīrModel() {
    setOfflineBusy(true)
    setOfflineMessage('Choose a GGUF model file.')
    try {
      const result = await importOfflineModel()
      setOfflineMessage(`Imported ${result.name} (${(result.sizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB). Tap Load Dhīr when ready.`)
      await refreshOfflineStatus()
    } catch (error) {
      setOfflineMessage(error instanceof Error ? error.message : 'Model import failed.')
    } finally {
      setOfflineBusy(false)
    }
  }

  async function loadDhīrModel() {
    setOfflineBusy(true)
    try {
      const result = await loadOfflineModel()
      setOfflineMessage(result.message || 'Dhīr model loaded.')
      await refreshOfflineStatus()
    } catch (error) {
      setOfflineMessage(error instanceof Error ? error.message : 'Dhīr model could not load.')
    } finally {
      setOfflineBusy(false)
    }
  }

  async function unloadDhīrModel() {
    setOfflineBusy(true)
    try {
      await unloadOfflineModel()
      setOfflineMessage('Dhīr model unloaded.')
      await refreshOfflineStatus()
    } catch (error) {
      setOfflineMessage(error instanceof Error ? error.message : 'Dhīr model could not unload.')
    } finally {
      setOfflineBusy(false)
    }
  }

  async function saveAndActivateOmniRoute() {
    const value = omniRouteKeyInput.trim()
    if (!value) {
      setOmniRouteMessage('Enter your OmniRoute key first.')
      return
    }
    try {
      await saveOmniRouteSecret(value)
      setOmniRouteKeyInput('')
      setOmniRouteMessage('Key encrypted on this device. Activating...')
      const active = await activateOmniRoute()
      setOmniRouteMessage(
        active
          ? 'OmniRoute connected to NOVA.'
          : 'Key saved securely. Activation is pending.'
      )
    } catch (error) {
      setOmniRouteMessage(
        error instanceof Error ? error.message : 'OmniRoute activation failed.'
      )
    }
  }

  async function activateSavedOmniRoute() {
    try {
      const active = await activateOmniRoute()
      setOmniRouteMessage(
        active ? 'OmniRoute connected to NOVA.' : 'OmniRoute is not configured.'
      )
    } catch (error) {
      setOmniRouteMessage(
        error instanceof Error ? error.message : 'Could not activate OmniRoute.'
      )
    }
  }

  async function refreshGoogle() {
    try {
      const response = await apiFetch('/api/google/status')
      setGoogleStatus(response.ok ? await response.json() : null)
    } catch {
      setGoogleStatus(null)
    }
  }

  async function refreshGodMode() {
    try {
      const response = await apiFetch('/api/security/god-mode')
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'God Mode status is unavailable.')
      setGodModeStatus(payload)
      setGodModeMessage('')
    } catch (error) {
      setGodModeStatus(null)
      setGodModeMessage(error instanceof Error ? error.message : 'Use a paired Android device token to access God Mode.')
    }
  }

  async function prepareGodModeActivation() {
    try {
      const response = await apiFetch('/api/security/god-mode/challenge', { method: 'POST' })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Could not prepare God Mode activation.')
      setGodModeChallenge(payload.challenge || '')
      setGodModeConfirmation('')
      setGodModeMessage('Challenge ready. Type the exact phrase below to continue.')
    } catch (error) {
      setGodModeMessage(error instanceof Error ? error.message : 'Could not prepare God Mode activation.')
    }
  }

  async function activateGodModeSession() {
    if (!godModeChallenge || godModeConfirmation !== 'ACTIVATE GOD MODE') return
    try {
      const response = await apiFetch('/api/security/god-mode/activate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge: godModeChallenge, confirmation: godModeConfirmation })
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'God Mode activation failed.')
      setGodModeChallenge('')
      setGodModeConfirmation('')
      setGodModeStatus({ active: true, expiresAt: payload.expiresAt, remainingMs: payload.sessionDurationMs || 0 })
      setGodModeMessage(payload.notice || 'God Mode activated.')
    } catch (error) {
      setGodModeChallenge('')
      setGodModeMessage(error instanceof Error ? error.message : 'God Mode activation failed. Prepare a new challenge.')
    }
  }

  async function deactivateGodModeSession() {
    try {
      const response = await apiFetch('/api/security/god-mode/deactivate', { method: 'POST' })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Could not deactivate God Mode.')
      setGodModeStatus({ active: false, expiresAt: null, remainingMs: 0 })
      setGodModeChallenge('')
      setGodModeConfirmation('')
      setGodModeMessage('God Mode is locked.')
    } catch (error) {
      setGodModeMessage(error instanceof Error ? error.message : 'Could not deactivate God Mode.')
    }
  }

  async function connectGoogle() {
    try {
      const response = await apiFetch('/api/google/connect')
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Could not start Google sign-in.')
      setGoogleMessage('Finish signing in in the browser, then tap Refresh.')
      window.open(payload.url, '_blank')
    } catch (error) {
      setGoogleMessage(error instanceof Error ? error.message : 'Could not start Google sign-in.')
    }
  }

  async function disconnectGoogleAccount() {
    try {
      await apiFetch('/api/google/disconnect', { method: 'POST' })
      setGoogleMessage('Disconnected.')
    } catch {
      setGoogleMessage('Could not disconnect. Try again.')
    }
    await refreshGoogle()
  }

  useEffect(() => {
    if (showSettings) {
      void refreshGoogle()
      void refreshGodMode()
    }
  }, [showSettings])

  useEffect(() => {
    if (showSettings) void refreshOfflineStatus()
  }, [showSettings])

  function toggleMute() {
    const next = !mutedRef.current
    mutedRef.current = next
    setMuted(next)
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
    await stopWakeWord().catch(() => {})
    setWakeWordActive(false)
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
      if (name === 'microphone') {
        const stream = await requestMicrophone()
        status = stream ? 'granted' : 'denied'
        stream?.getTracks().forEach((track) => track.stop())
      } else if (name === 'camera') {
        const stream = await requestCamera()
        status = stream ? 'granted' : 'denied'
        stream?.getTracks().forEach((track) => track.stop())
      } else if (name === 'location') {
        status = await requestLocation() ? 'granted' : 'denied'
      } else {
        status = await requestNotifications()
      }
    } catch {
      status = 'denied'
    }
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

  const extras = (message: Message) => (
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
  )

  return (
    <main className={`app rx-app ${hasStage ? 'rx-has-stage' : ''} ${tiny ? 'rx-tiny' : ''}`}>
      <nav className="rx-topbar">
        <button type="button" className={`rx-btn ${showFullHistory ? 'on' : ''}`} onClick={() => setShowFullHistory(value => !value)}>
          History
        </button>
        <button type="button" className={`rx-btn rx-keep ${tiny ? 'on' : ''}`} onClick={() => setTiny(value => !value)}>
          Tiny
        </button>
        <button type="button" className="rx-btn" onClick={clearView}>
          Clear view
        </button>
        <button type="button" className={`rx-btn alert ${showCamera ? 'on' : ''}`} onClick={() => setShowCamera(value => !value)}>
          Camera
        </button>
        <span className="rx-label">Camera source</span>
        <select
          className="rx-select"
          value={cameraId}
          onChange={event => setCameraId(event.target.value)}
          aria-label="Camera source"
        >
          <option value="">Default camera</option>
          {cameraDevices.map(device => (
            <option key={device.id} value={device.id}>{device.label}</option>
          ))}
        </select>
        <button type="button" className="rx-btn" onClick={() => setShowMenu(value => !value)} aria-label="Open menu">
          Menu
        </button>
      </nav>

      {showMenu && (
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
          <button onClick={() => { setShowPermissions(value => !value); setShowMenu(false) }}>
            Device Permissions
          </button>
          <button onClick={() => { clearChat(); setShowMenu(false) }}>
            Clear Chat
          </button>
          <button onClick={() => { setShowSettings(true); setShowMenu(false) }}>Settings</button>
        </section>
      )}
      {showSettings && (
        <section className="settings-panel" role="dialog" aria-label="NOVA Settings">
          <div className="settings-heading">
            <div><h2>Settings</h2><p>Choose NOVA's intelligence engine.</p></div>
            <button className="panel-close" onClick={() => setShowSettings(false)}>×</button>
          </div>
          <div className="settings-token">
            <label htmlFor="nova-api-base">NOVA server address (leave blank for same-origin web mode)</label>
            <input
              id="nova-api-base"
              type="url"
              inputMode="url"
              autoComplete="url"
              placeholder="http://127.0.0.1:3001"
              value={apiBaseInput}
              onChange={event => setApiBaseInput(event.target.value)}
            />
            <button type="button" onClick={() => {
              try {
                setApiBaseUrl(apiBaseInput)
                setApiBaseMessage('Server address saved. Reopen NOVA to reconnect.')
              } catch (error) {
                setApiBaseMessage(error instanceof Error ? error.message : 'Invalid server address.')
              }
            }}>Save server address</button>
            <button type="button" disabled={discoveryBusy} onClick={async () => {
              setDiscoveryBusy(true)
              setDiscoveryMessage('')
              try {
                const found = await discoverLocalServers()
                setDiscoveredServers(found)
                setDiscoveryMessage(found.length
                  ? `Found ${found.length} NOVA server(s). Select one to fill its HTTPS address.`
                  : 'No NOVA servers were found on this Wi-Fi network.')
              } catch (error) {
                setDiscoveryMessage(error instanceof Error ? error.message : 'Local discovery failed.')
              } finally {
                setDiscoveryBusy(false)
              }
            }}>{discoveryBusy ? 'Searching Wi-Fi...' : 'Find NOVA on this Wi-Fi'}</button>
            {discoveryMessage && <p role="status">{discoveryMessage}</p>}
            {discoveredServers.map(server => (
              <div key={server.host + ':' + server.httpsPort} className="activity-item">
                <strong>{server.name}</strong>
                <p>{server.host}:{server.httpsPort}</p>
                <button type="button" onClick={() => {
                  setApiBaseInput(server.url)
                  setApiBaseMessage('Address selected. Save it after confirming the HTTPS certificate is trusted.')
                }}>Use this server</button>
              </div>
            ))}
            {apiBaseMessage && <p role="status">{apiBaseMessage}</p>}
            <p>Use http://127.0.0.1:3001 for a server on this phone. For other devices, use a trusted HTTPS address; Android blocks plain HTTP to other devices. Never enter an address you do not trust.</p>
          </div>
          <div className="settings-token">
            <label htmlFor="nova-token">Optional master/device token (protected security and remote access)</label>
            <input
              id="nova-token"
              type="password"
              autoComplete="off"
              value={tokenInput}
              onChange={event => {
                setTokenInput(event.target.value)
                setTokenSaved(false)
              }}
            />
            <button
              type="button"
              onClick={() => {
                setApiToken(tokenInput.trim())
                setTokenSaved(true)
              }}
            >
              {tokenSaved ? 'Saved' : 'Save token'}
            </button>
          </div>
          <div className="settings-token">
            <div className="settings-token">
              <label htmlFor="omniroute-key">OmniRoute API key (encrypted on this Android device)</label>
              <input
                id="omniroute-key"
                type="password"
                autoComplete="off"
                value={omniRouteKeyInput}
                onChange={event => setOmniRouteKeyInput(event.target.value)}
                placeholder="Paste your OmniRoute key"
              />
              <button type="button" onClick={() => void saveAndActivateOmniRoute()}>
                Save securely & connect
              </button>
              <button type="button" onClick={() => void activateSavedOmniRoute()}>
                Activate saved key
              </button>
              {omniRouteMessage && <p>{omniRouteMessage}</p>}
            </div>
            <label>Google (read-only calendar and Gmail)</label>
            <p>
              {googleStatus === null
                ? 'Cannot reach the server. Check the access token above.'
                : !googleStatus.configured
                  ? 'Not set up on the server yet (see NOVA_FIXES.md).'
                  : googleStatus.connected
                    ? 'Connected.'
                    : 'Not connected.'}
            </p>
            {googleStatus?.configured && (
              googleStatus.connected ? (
                <button type="button" onClick={() => void disconnectGoogleAccount()}>Disconnect Google</button>
              ) : (
                <button type="button" onClick={() => void connectGoogle()}>Connect Google</button>
              )
            )}
            <button type="button" onClick={() => void refreshGoogle()}>Refresh</button>
            {googleMessage && <p>{googleMessage}</p>}
          </div>
          <div className="settings-mode">
            <strong>God Mode · Restricted execution</strong>
            <p>{godModeStatus?.active
              ? `Active until ${godModeStatus.expiresAt ? new Date(godModeStatus.expiresAt).toLocaleTimeString() : 'expiry'}. The session expires automatically after five minutes.`
              : 'Locked. Only a paired NOVA Android device can activate this mode.'}</p>
            <p>Activation requires a one-time server challenge and the exact phrase ACTIVATE GOD MODE. High-risk tools remain blocked until individual action approval is implemented.</p>
            {godModeStatus?.active ? (
              <button type="button" onClick={() => void deactivateGodModeSession()}>Deactivate God Mode</button>
            ) : (
              <>
                <button type="button" onClick={() => void prepareGodModeActivation()}>Prepare activation</button>
                {godModeChallenge && <>
                  <label htmlFor="nova-god-mode-confirmation">Type ACTIVATE GOD MODE</label>
                  <input id="nova-god-mode-confirmation" autoComplete="off" value={godModeConfirmation} onChange={event => setGodModeConfirmation(event.target.value)} />
                  <button type="button" disabled={godModeConfirmation !== 'ACTIVATE GOD MODE'} onClick={() => void activateGodModeSession()}>Activate for five minutes</button>
                </>}
              </>
            )}
            <button type="button" onClick={() => void refreshGodMode()}>Refresh God Mode status</button>
            {godModeMessage && <p role="status">{godModeMessage}</p>}
          </div>
          <div className="settings-mode">
            <label htmlFor="nova-ai-mode">AI mode</label>
            <select id="nova-ai-mode" value={aiMode} onChange={event => updateAIMode(event.target.value as AIMode)}>
              <option value="auto">Automatic · Online when available, Dhīr when offline</option>
              <option value="online">Online only · Free-only routing</option>
              <option value="offline">Offline only · Dhīr on this phone</option>
            </select>
            <p>Automatic mode uses NOVA's online free-only engine when the server is reachable. If it is offline, NOVA uses the loaded local Dhīr model. Paid-model fallback is never enabled.</p>
          </div>
          <div className="settings-mode">
            <strong>Offline AI · Dhīr native engine</strong>
            <p>{offlineStatus
              ? offlineStatus.modelLoaded
                ? `Engine ready · Dhīr loaded · ${(offlineStatus.modelSizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB`
                : offlineStatus.modelImported
                  ? `Engine ready · Model imported · ${(offlineStatus.modelSizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB · Not loaded`
                  : offlineStatus.nativeLibraryLoaded
                    ? 'Engine ready · Import a GGUF model'
                    : offlineStatus.buildInfo
              : 'Checking native offline engine...'}
            </p>
            {offlineStatus?.buildInfo && <small>{offlineStatus.buildInfo}</small>}
            <button type="button" disabled={offlineBusy || !offlineStatus?.nativeLibraryLoaded} onClick={() => void importDhīrModel()}>Import GGUF model</button>
            <button type="button" disabled={offlineBusy || !offlineStatus?.modelImported || offlineStatus.modelLoaded} onClick={() => void loadDhīrModel()}>Load Dhīr</button>
            <button type="button" disabled={offlineBusy || !offlineStatus?.modelLoaded} onClick={() => void unloadDhīrModel()}>Unload Dhīr</button>
            <button type="button" disabled={offlineBusy} onClick={() => void refreshOfflineStatus()}>Refresh offline status</button>
            {offlineMessage && <p role="status">{offlineMessage}</p>}
          </div>

        </section>
      )}

      <section className="rx-stage">
        {showFullHistory ? (
          <div className="rx-history" ref={messagesContainerRef}>
            {messages.length === 0 && <div className="rx-empty">NO TRANSMISSIONS YET</div>}
            {messages.map(message => (
              <article className={`rx-msg ${message.role}`} key={message.id}>
                <div className="rx-msg-meta">{message.role === 'user' ? 'YOU' : 'NOVA'}</div>
                <div className="rx-md">
                  <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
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
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                      {formatMarkdown(stageMessage.content)}
                    </ReactMarkdown>
                  </div>
                </article>
                {extras(stageMessage)}
              </>
            )}
            {busy && (
              <article className="rx-card">
                <header><i />NOVA // PROCESSING</header>
                <p>{agentProgress || 'Working on your request...'}</p>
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
          <span>FREE AI</span>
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

      <section className="activity-panel" hidden={!showMemory}>
        <div className="chat-heading">
          <h3>Memory ({memories.length})</h3>
          <button className="panel-close" onClick={() => setShowMemory(false)}>×</button>
          <button className="clear-chat" aria-pressed={memoryEnabled} onClick={() => {
            const next = !memoryEnabled
            setMemoryEnabled(next)
            setMemoryEnabledState(next)
          }}>
            Automatic memory: {memoryEnabled ? 'On' : 'Off'}
          </button>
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

        {memories.length === 0 ? (
          <p>No saved memories yet.</p>
        ) : (
          memories.map(memory => (
            <div className="activity-item" key={memory.id}>
              <span>{memory.content}</span>
              <button
                className="clear-chat"
                onClick={() => {
                  deleteMemory(memory.id)
                  refreshMemories()
                }}
              >
                Delete
              </button>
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
        <div className="permission-grid">
          {permissionNames.map((name) => (
            <div className="permission-item" key={name}>
              <span>{name[0].toUpperCase() + name.slice(1)}</span>
              <span className={permissions[name] === 'granted' ? 'status-granted' : 'status-other'}>
                {permissions[name]}
              </span>
              {permissions[name] !== 'granted' && (
                <button onClick={() => enablePermission(name)}>Enable</button>
              )}
            </div>
          ))}
        </div>
      </section>

      </div>

      {showAttachments && <div className="attachment-menu"><button type="button" onClick={() => fileInputRef.current?.click()}>＋ Add image or file</button></div>}
      <input ref={fileInputRef} type="file" accept="image/*,.pdf,.docx,.xlsx,.pptx,.zip,.txt,.md,.csv,.json,.xml,.html,.css,.js,.ts,.tsx,.jsx,.py,.java,.kt,.c,.cpp,.h,.hpp,.go,.rs,.php,.sql,.sh,.yaml,.yml,.toml,.log" multiple hidden onChange={handleFileSelect} />
      {selectedFiles.length > 0 && (
        <div className="image-preview" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {selectedFiles.map((file, index) => (
            <div key={`${file.name}-${index}`} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span aria-hidden="true">📎</span>
              <span style={{ flex: 1, overflowWrap: 'anywhere' }}>
                {file.name} ({(file.size / 1024 / 1024).toFixed(2)} MB)
              </span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={() => setSelectedFiles(current => current.filter((_, i) => i !== index))}
              >×</button>
            </div>
          ))}
        </div>
      )}
      {selectedImage && (
        <div className="image-preview">
          <img src={selectedImage} alt="Selected image" />
          <button type="button" onClick={() => setSelectedImage(null)}>×</button>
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
          Img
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
        {busy ? (
          <button
            type="button"
            className="rx-btn send"
            onClick={() => void stopCurrentTask()}
            aria-label="Stop current NOVA task"
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="rx-btn send"
            onClick={() => void sendMessage()}
            disabled={!input.trim() && !selectedImage && selectedFiles.length === 0}
          >
            Send
          </button>
        )}
      </form>
    </main>
  )
}
