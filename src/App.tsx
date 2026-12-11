import { createId } from './core/createId'
import { apiFetch, getApiToken, setApiToken, getApiBaseUrl, setApiBaseUrl, initializeApiTokenStorage } from './services/api'
import { getDeviceKey, setDeviceKey, initializeDeviceKeys } from './core/deviceKeys'
import { getOnDeviceModelStatus, listOnDeviceModels, importOnDeviceModel, deleteOnDeviceModel, downloadRecommendedOnDeviceModel, cancelOnDeviceModelDownload, addModelDownloadProgressListener, getNativeInferenceStatus, loadNativeModel, generateNativeResponse, cancelNativeGeneration, unloadNativeModel, type NovaStoredModel, type ModelDownloadProgress, type NativeInferenceStatus } from './services/onDeviceModels'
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
import { scheduleReminder, cancelReminder } from './services/schedulerService'
import { isBiometricEnabled, biometricAuthenticate, setBiometricEnabled } from './services/biometricService'
import { openExternalUrl } from './services/nativeShell'
import MessageExtras from './components/MessageExtras'
import { ClaimReviewPanel, ReviewedKnowledgePanel, type ClaimReview } from './components/ClaimReviewPanel'
import DraftHistoryPanel from './components/DraftHistoryPanel'
import CameraPanel from './components/CameraPanel'
import NovaRing, { type RingState } from './components/NovaRing'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { useEffect, useRef, useState } from 'react'
import { listenOnce, listenNativeLive } from './services/voiceService'
import { startReminderScheduler } from './services/reminderService'
import { captureSharedContext } from './services/sharedContext'
import {
  addWakeWordListener,
  addWakeWordErrorListener,
  startWakeWord,
  stopWakeWord,
  isWakeWordSupported,
} from './services/wakeWordService'
import { speakText } from './services/speechService'
import { speakWithFishAudio, stopFishAudio } from './services/fishAudioService'
import { createStreamingSpeaker, type StreamingSpeaker } from './services/streamingSpeech'
import { MAX_POLL_RETRIES, isRetryablePollStatus, pollRetryDelay } from './services/pollRetry'
import {
  checkPermission,
  requestMicrophone,
  requestCamera,
  requestLocation,
  requestNotifications,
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
import { getSentinelEvents, clearSentinelEvents, type SentinelEvent } from './core/sentinel'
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
  taskId?: string
  claimReviews?: ClaimReview[]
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
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLElement | null>(null)
  const stageScrolledRef = useRef(false)
  const [messages, setMessages] = useState<Message[]>(loadMessages)
  const [latestReply, setLatestReply] = useState<Message | null>(null)
  const [replyFading, setReplyFading] = useState(false)
  const replyHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const replyFadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [input, setInput] = useState('')
  const hasSavedChatMode = useRef(Boolean(localStorage.getItem('nova-chat-mode')))
  const [chatMode, setChatMode] = useState<'server' | 'local'>(() => localStorage.getItem('nova-chat-mode') === 'local' ? 'local' : 'server')
  const [busy, setBusy] = useState(false)
  const [agentProgress, setAgentProgress] = useState('')
  const [agentProgressSteps, setAgentProgressSteps] = useState<string[]>([])
  const [liveReply, setLiveReply] = useState('')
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
  const [showReminders, setShowReminders] = useState(false)
  const [appLocked, setAppLocked] = useState(false)
  const [biometricEnabledState, setBiometricEnabledState] = useState(false)
  const [reminderText, setReminderText] = useState('')
  const [reminderTime, setReminderTime] = useState('')
  const [reminderNotice, setReminderNotice] = useState('')
  const [reminders, setReminders] = useState<Array<{ id: number; text: string; when: number }>>(() => {
    try { return JSON.parse(localStorage.getItem('nova-reminders') || '[]') } catch { return [] }
  })
  const [showKnowledge, setShowKnowledge] = useState(false)
  const [showDraftHistory, setShowDraftHistory] = useState(false)
  const [memories, setMemories] = useState<MemoryItem[]>(getMemories)
  const [memoryConsent, setMemoryConsent] = useState(() => localStorage.getItem('nova-memory-consent') === 'true')
  const [memoryCloudConsent, setMemoryCloudConsent] = useState(false)
  const [memoryPrivacyNotice, setMemoryPrivacyNotice] = useState('')
  const [memoryDraft, setMemoryDraft] = useState('')
  const [memoryDraftError, setMemoryDraftError] = useState('')
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null)
  const [editingMemoryContent, setEditingMemoryContent] = useState('')
  const [memoryEditError, setMemoryEditError] = useState('')
  const [memorySearch, setMemorySearch] = useState('')
  const [memoryImportPreview, setMemoryImportPreview] = useState<MemoryItem[] | null>(null)
  const [memoryImportMessage, setMemoryImportMessage] = useState('')
  const memoryImportInputRef = useRef<HTMLInputElement>(null)
  const [pendingMemoryActions, setPendingMemoryActions] = useState<Array<{ type: 'add' | 'update'; id?: string; content: string }>>([])
  const [showMenu, setShowMenu] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [sentinelEvents, setSentinelEvents] = useState<SentinelEvent[]>(getSentinelEvents)
  const [showCamera, setShowCamera] = useState(false)
  const [draftStatus, setDraftStatus] = useState<Record<string, string>>({})
  const [tokenInput, setTokenInput] = useState<string>(getApiToken)
  const [tokenSaved, setTokenSaved] = useState(false)
  const [tokenSaveError, setTokenSaveError] = useState('')
  const [apiBaseUrlInput, setApiBaseUrlInput] = useState<string>(getApiBaseUrl)
  const [apiBaseUrlMessage, setApiBaseUrlMessage] = useState('')
  const [inAppKeys, setInAppKeys] = useState({
    groq: getDeviceKey('groq'),
    fish: getDeviceKey('fish'),
    tavily: getDeviceKey('tavily'),
    voice: getDeviceKey('voice'),
  })
  const [inAppKeysMessage, setInAppKeysMessage] = useState('')
  const confirmingRef = useRef(false)
  const [actionStatus, setActionStatus] = useState<Record<string, string>>({})
  const [googleStatus, setGoogleStatus] = useState<{ configured: boolean; connected: boolean } | null>(null)
  const [googleMessage, setGoogleMessage] = useState('')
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
  const [selectedFiles, setSelectedFiles] = useState<Array<{ name: string; mime: string; size: number; text?: string; dataUrl?: string }>>([])
  const [showPermissions, setShowPermissions] = useState(false)
  const [activities, setActivities] = useState<ActivityEvent[]>(getActivityLog)
  const [backendStatus, setBackendStatus] = useState<'checking' | 'online' | 'offline' | 'local'>('checking')
  const [localModelStatus, setLocalModelStatus] = useState<{
    provider?: string; local?: boolean; reachable?: boolean; configuredModel?: string;
    modelAvailable?: boolean | null; availableModels?: string[]; message?: string; error?: string;
  } | null>(null)
  const [onDeviceModelStatus, setOnDeviceModelStatus] = useState<{
    storageAvailable: boolean; availableBytes: number; modelCount: number;
    runtimeAvailable: boolean; runtime: string; message: string;
  } | null>(null)
  const [onDeviceModels, setOnDeviceModels] = useState<NovaStoredModel[]>([])
  const [modelStoreMessage, setModelStoreMessage] = useState('')
  const [modelStoreBusy, setModelStoreBusy] = useState(false)
  const [nativeInferenceStatus, setNativeInferenceStatus] = useState<NativeInferenceStatus | null>(null)
  const [localTestPrompt, setLocalTestPrompt] = useState('Explain what NOVA can do in one short paragraph.')
  const [localTestOutput, setLocalTestOutput] = useState('')
  const [localInferenceBusy, setLocalInferenceBusy] = useState(false)
  const [modelDownloadProgress, setModelDownloadProgress] = useState<ModelDownloadProgress | null>(null)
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
    let active = true
    void Promise.all([initializeDeviceKeys(), initializeApiTokenStorage()]).then(() => {
      if (!active) return
      setInAppKeys({ groq: getDeviceKey('groq'), fish: getDeviceKey('fish'), tavily: getDeviceKey('tavily'), voice: getDeviceKey('voice') })
      setTokenInput(getApiToken())
    }).catch(() => {
      if (active) setInAppKeysMessage('Secure storage could not be opened. Re-enter your provider keys in Settings.')
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    startReminderScheduler()
    const shared = captureSharedContext()
    if (shared) setInput((current) => current || shared)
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

      // navigator.onLine only reports a network link. Verify that the public
      // internet is reachable before treating a reconnect as recovery.
      const connectivityController = new AbortController()
      const connectivityTimeout = setTimeout(() => connectivityController.abort(), 6000)
      try {
        await fetch('https://connectivitycheck.gstatic.com/generate_204', {
          method: 'GET',
          mode: 'no-cors',
          cache: 'no-store',
          signal: connectivityController.signal,
        })
      } catch {
        if (active) setBackendStatus('offline')
        return
      } finally {
        clearTimeout(connectivityTimeout)
      }

      try {
        const response = await apiFetch('/api/status', {
          method: 'GET',
          cache: 'no-store',
        }, 10000)

        if (!response.ok) throw new Error('Backend unavailable')

        const data = await response.json()
        if (data.core === 'in-app' && data.serverConfigured === false) {
          if (active) setBackendStatus('local')
          return
        }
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
      if (active) {
        // Barge-in: cut NOVA's speech the moment the wake word fires.
        streamSpeakerRef.current?.stop()
        stopFishAudio()
        window.speechSynthesis?.cancel?.()
        setSpeaking(false)
        startListeningRef.current()
      }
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

    if (!appForeground || busy || listening || speaking || (chatMode === 'local' && nativeInferenceStatus?.modelLoaded)) {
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
  }, [appForeground, busy, listening, speaking, chatMode, nativeInferenceStatus?.modelLoaded])

  useEffect(() => {
    localStorage.setItem('nova-voice-language', voiceLanguage)
  }, [voiceLanguage])

  useEffect(() => {
    localStorage.setItem('nova-chat-mode', chatMode)
  }, [chatMode])

  useEffect(() => {
    localStorage.setItem('nova-reminders', JSON.stringify(reminders))
  }, [reminders])

  useEffect(() => {
    let active = true
    void isBiometricEnabled().then(enabled => {
      if (active) {
        setBiometricEnabledState(enabled)
        if (enabled) setAppLocked(true)
      }
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!appLocked) return
    void biometricAuthenticate('NOVA', 'Unlock NOVA').then(ok => {
      if (ok) setAppLocked(false)
    })
  }, [appLocked])

  const automaticOfflineFallback = useRef(false)

  useEffect(() => {
    // Automatically move to the phone model when the online backend is unreachable.
    // Only switch back automatically if NOVA itself made this fallback; a user's
    // deliberate Phone-mode choice remains respected.
    if (backendStatus === 'offline') {
      if (nativeInferenceStatus?.modelLoaded && chatMode !== 'local') {
        automaticOfflineFallback.current = true
        setChatMode('local')
      }
      return
    }

    if ((backendStatus === 'online' || (backendStatus === 'local' && navigator.onLine)) && automaticOfflineFallback.current) {
      automaticOfflineFallback.current = false
      setChatMode('server')
    }
  }, [backendStatus, nativeInferenceStatus?.modelLoaded, chatMode])

  useEffect(() => {
    localStorage.setItem(
      CHAT_KEY,
      JSON.stringify(
        messages.map(m => ({ id: m.id, role: m.role, content: m.content, cards: m.cards, files: m.files }))
      )
    )
    const container = messagesContainerRef.current
    if (container) container.scrollTop = container.scrollHeight
    const stage = stageRef.current
    if (stage) stage.scrollTo({ top: stage.scrollHeight, behavior: 'smooth' })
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
    event.target.value = ''
    if (!files.length) return

    for (const file of files) {
      if (file.size > 30 * 1024 * 1024) {
        alert(`${file.name} must be smaller than 30 MB.`)
        return
      }
    }

    const imageFile = files.find(f => f.type.startsWith('image/'))
    if (imageFile) {
      if (imageFile.size > 5 * 1024 * 1024) {
        alert('Image must be smaller than 5 MB.')
        return
      }
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setSelectedImage(reader.result)
          setShowAttachments(false)
        }
      }
      reader.readAsDataURL(imageFile)
    }

    const otherFiles = files.filter(f => !f.type.startsWith('image/'))
    if (otherFiles.length) {
      setSelectedImage(null)
      void Promise.all(otherFiles.map(file => new Promise<void>((resolve) => {
        const textLike = file.type.startsWith('text/') || /\.(txt|md|markdown|csv|tsv|json|jsonl|log|xml|ya?ml|html?|css|js|jsx|ts|tsx|py|java|kt|c|h|cpp|sh|sql|ini|conf|srt|vtt)$/i.test(file.name)
        if (textLike) {
          const reader = new FileReader()
          reader.onload = () => {
            setSelectedFiles(current => [...current, {
              name: file.name,
              mime: file.type || 'text/plain',
              size: file.size,
              text: (typeof reader.result === 'string' ? reader.result : '').slice(0, 40000),
            }])
            resolve()
          }
          reader.readAsText(file)
        } else {
          const reader = new FileReader()
          reader.onload = () => {
            setSelectedFiles(current => [...current, {
              name: file.name,
              mime: file.type || 'application/octet-stream',
              size: file.size,
              ...(typeof reader.result === 'string' ? { dataUrl: reader.result } : {}),
            }])
            resolve()
          }
          reader.readAsDataURL(file)
        }
      })))
      setShowAttachments(false)
    }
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

  function canExtractMemory(text: string): boolean {
    if (text.trim().length < 20 || text.length > 1000) return false

    const sensitive = /password|passcode|api.?key|secret|token|otp|medical|diagnos|medication|bank|credit.?card|debit.?card|account.?number|phone.?number|email.?address|home.?address|aadhaar|passport|precise.?location/i

    return !sensitive.test(text)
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

  async function sendMessage(text = input, imageOverride?: string) {
    const content = text.trim()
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

    // Speech follows the stream: sentences are read as soon as they arrive.
    streamSpeakerRef.current?.stop()
    const streamSpeaker = createStreamingSpeaker({
      clean: cleanSpeechText,
      isMuted: () => mutedRef.current,
      language: voiceLanguage,
    })
    streamSpeakerRef.current = streamSpeaker

    const fileBlock = filesToSend.length
      ? filesToSend.map(f => f.text
          ? `\n\nAttached file: ${f.name}\n\`\`\`\n${f.text}\n\`\`\``
          : `\n\nAttached file: ${f.name} (${f.mime || 'unknown type'}, ${Math.max(1, Math.round(f.size / 1024))} KB). The contents of this file cannot be read on the phone; say so plainly and offer what can be done with it.`
        ).join('')
      : ''
    const outgoing = `${content}${fileBlock}`.trim()
    const attachmentsForAgent = filesToSend.length
      ? filesToSend.map(f => ({
          name: f.name,
          mime: f.mime,
          size: f.size,
          ...(f.text ? { text: f.text } : {}),
          ...(f.dataUrl ? { dataUrl: f.dataUrl } : {}),
        }))
      : undefined
    const attachmentForAgent = imageToSend
      ? {
          name: `attached-image.${(imageToSend.match(/^data:image\/([a-z0-9+.-]+)/i)?.[1] || 'jpeg').replace('jpeg', 'jpg')}`,
          mime: imageToSend.match(/^data:(image\/[a-z0-9+.-]+)/i)?.[1] || 'image/jpeg',
          dataUrl: imageToSend,
        }
      : filesToSend.length === 1
        ? attachmentsForAgent?.[0]
        : undefined

    const userMessage: Message = {
      id: createId(),
      role: 'user',
      content: outgoing || 'Please describe this image.',
    }
    const nextMessages = [...messages, userMessage].slice(-30)
    setMessages(nextMessages)
    setInput('')
    setSelectedImage(null)
    setSelectedFiles([])
    setLiveReply('')
    setAgentProgressSteps([])
    setBusy(true)
    logActivity('Message sent', content.slice(0, 80))
    refreshActivity()

    try {
      if (chatMode === 'local') {
        if (imageToSend) throw new Error('Image chat is not enabled in Local mode yet. Switch to Online mode for image analysis.')
        if (!nativeInferenceStatus?.modelLoaded) throw new Error('No phone model is loaded. Open Settings → Phone model library and load a model first.')
        setAgentProgress('Generating on this phone · no server connection')
        const context = nextMessages.slice(-6).map(message => `${message.role}: ${message.content.slice(0, 1000)}`).join('\n\n')
        const prompt = [
          'You are NOVA, an independent AI assistant running locally on this phone.',
          'Be honest about uncertainty. You have no web access, external tools, or current information in Local mode.',
          'Do not claim to have searched, accessed device data, or performed actions. Explain that online tools are unavailable while running on this phone.',
          '', context, '', 'assistant:'
        ].join('\n')
        const reply = await generateNativeResponse(prompt, 160)
        if (currentRequest !== requestId.current) return
        const assistantMessage: Message = { id: createId(), role: 'assistant', content: reply || '(The local model returned an empty response.)' }
        setMessages(current => [...current, assistantMessage].slice(-40))
        showReply(assistantMessage)
        setLastModel(`PHONE · ${nativeInferenceStatus.activeModelId || 'LOCAL MODEL'}`)
        logActivity('NOVA replied locally', assistantMessage.content.slice(0, 100))
        refreshActivity()
        try {
          if (!mutedRef.current) {
            setSpeaking(true)
            await speakText(cleanSpeechText(assistantMessage.content))
          }
        } catch { /* device TTS unavailable */ } finally {
          if (currentRequest === requestId.current) {
            setSpeaking(false)
            scheduleReplyExpiry()
          }
        }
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
          ...(attachmentsForAgent && attachmentsForAgent.length ? { attachments: attachmentsForAgent } : {}),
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
          throw error
        }

        if (!statusResponse.ok) {
          if (isRetryablePollStatus(statusResponse.status) && retryPoll()) continue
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
          setLiveReply(partialText)
          streamSpeaker.update(partialText)
          if (streamSpeaker.hasSpoken()) setSpeaking(true)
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
        taskId,
        claimReviews: Array.isArray(data.claimVerification?.results) && data.claimVerification.results.length
          ? data.claimVerification.results as ClaimReview[]
          : undefined,
      }
      setMessages((current) => [...current, assistantMessage].slice(-40))
      showReply(assistantMessage)
      setBusy(false)
            logActivity(
        'NOVA replied',
        `Model: ${data.model || 'Unknown'} | ${data.reply.slice(0, 80)}`
      )
      refreshActivity()

            if (memoryConsent && !imageToSend && canExtractMemory(content)) {
        setPendingMemoryActions([])
        void apiFetch('/api/memory/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            consent: true,
            cloudConsent: memoryCloudConsent,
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
          .then(async response => {
            const result = await response.json().catch(() => ({}))
            if (!response.ok) {
              if (result.error === 'cloud_consent_required') {
                setMemoryPrivacyNotice('Memory suggestions were not sent: the configured memory endpoint is remote. Enable the separate cloud-processing permission only if you want selected eligible messages and memory notes sent there.')
                setShowMemory(true)
              }
              return null
            }
            return result
          })
          .then(result => {
            if (localStorage.getItem('nova-memory-consent') !== 'true') return
            if (!Array.isArray(result?.actions)) return
            const suggestions = result.actions.filter((action: any) =>
              action &&
              (action.type === 'add' || action.type === 'update') &&
              typeof action.content === 'string' &&
              action.content.trim().length > 0 &&
              (action.type !== 'update' || typeof action.id === 'string')
            ).slice(0, 3)
            setPendingMemoryActions(suggestions)
            if (suggestions.length > 0) setShowMemory(true)
          })
          .catch(() => {})
            }

      try {
        if (mutedRef.current) {
          streamSpeaker.stop()
        } else {
          // Reads only what has not been heard yet, so a streamed answer is never
          // repeated and a short reply is still read once.
          setSpeaking(true)
          await streamSpeaker.finish(data.reply)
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

      // A message the user clearly asked to send goes out now; anything NOVA
      // merely proposed is still read out and waits for a clear yes.
      if (currentRequest === requestId.current && assistantMessage.drafts?.length) {
        const direct = assistantMessage.drafts.filter(draft => draft.sendNow)
        const ask = assistantMessage.drafts.filter(draft => !draft.sendNow)
        for (const draft of direct) {
          setAgentProgress(`Sending the ${draft.kind} to ${draft.to}...`)
          const spoken = await resolveDraft(draft, 'send')
          logActivity('Message sent', `${draft.kind} to ${draft.to}`)
          refreshActivity()
          await speakNow(spoken)
        }
        if (ask.length) await confirmDraftsByVoice(ask)
      }

      // Phone actions the user asked for run at once; the rest wait for a yes.
      if (currentRequest === requestId.current && assistantMessage.actions?.length) {
        const direct = assistantMessage.actions.filter(action => action.runNow)
        const ask = assistantMessage.actions.filter(action => !action.runNow)
        for (const action of direct) {
          const spoken = await resolveAction(action, 'run')
          if (spoken.startsWith('That did not work.')) {
            const correctedMessage = { ...assistantMessage, content: spoken }
            setMessages(current => current.map(message =>
              message.id === assistantMessage.id ? correctedMessage : message
            ))
            showReply(correctedMessage)
          }
          logActivity('Phone action', action.summary)
          refreshActivity()
          await speakNow(spoken)
        }
        if (ask.length) await confirmActionsByVoice(ask)
      }
    } catch (error) {
      if (controller.signal.aborted || currentRequest !== requestId.current) return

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

  async function refreshLocalModelStatus() {
    try {
      const response = await apiFetch('/api/model/status', { method: 'GET', cache: 'no-store' }, 7000)
      const payload = await response.json().catch(() => ({}))
      setLocalModelStatus(payload)
    } catch {
      setLocalModelStatus({ local: true, reachable: false, error: 'Could not check the local model. Confirm the server version and network connection.' })
    }
  }

  async function refreshOnDeviceModels() {
    try {
      const [status, models] = await Promise.all([
        getOnDeviceModelStatus(),
        listOnDeviceModels(),
      ])
      const inference = await getNativeInferenceStatus()
      setOnDeviceModelStatus(status)
      setOnDeviceModels(models)
      setNativeInferenceStatus(inference)
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Could not read on-device model storage.')
    }
  }

  async function loadLocalModel(model: NovaStoredModel) {
    setLocalInferenceBusy(true)
    setLocalTestOutput('')
    setModelStoreMessage(`Loading ${model.name} into phone memory. This may take a while.`)
    try {
      await loadNativeModel(model.id, 1024, 2)
      const status = await getNativeInferenceStatus()
      setNativeInferenceStatus(status)
      setModelStoreMessage(`Loaded ${model.name} locally. Generation runs on this phone.`)
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Could not load the local model.')
    } finally {
      setLocalInferenceBusy(false)
    }
  }

  async function runLocalModelTest() {
    setLocalInferenceBusy(true)
    setLocalTestOutput('')
    try {
      const output = await generateNativeResponse(localTestPrompt, 128)
      setLocalTestOutput(output || '(The model returned an empty response.)')
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Local generation failed.')
    } finally {
      setLocalInferenceBusy(false)
      const status = await getNativeInferenceStatus().catch(() => null)
      if (status) setNativeInferenceStatus(status)
    }
  }

  async function cancelLocalModelTest() {
    try {
      await cancelNativeGeneration()
      setModelStoreMessage('Cancellation requested for local generation.')
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Could not cancel local generation.')
    }
  }

  async function unloadLocalModel() {
    setLocalInferenceBusy(true)
    try {
      await unloadNativeModel()
      setNativeInferenceStatus(await getNativeInferenceStatus())
      setModelStoreMessage('Local model unloaded from phone memory.')
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Could not unload local model.')
    } finally {
      setLocalInferenceBusy(false)
    }
  }

  async function importOnDeviceModelFile() {
    setModelStoreBusy(true)
    setModelStoreMessage('')
    try {
      const result = await importOnDeviceModel()
      if (result.cancelled) {
        setModelStoreMessage('Import cancelled.')
      } else if (result.model) {
        setModelStoreMessage(`Imported ${result.model.name}. SHA-256: ${result.model.sha256 || 'not available'}`)
      }
      await refreshOnDeviceModels()
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Model import failed.')
    } finally {
      setModelStoreBusy(false)
    }
  }

  async function downloadRecommendedModelFile() {
    setModelStoreBusy(true)
    setModelDownloadProgress({ downloadedBytes: 0, totalBytes: 0, percent: 0 })
    setModelStoreMessage('Connecting to the official Qwen model repository...')
    let progressListener: Awaited<ReturnType<typeof addModelDownloadProgressListener>> = null
    try {
      progressListener = await addModelDownloadProgressListener(progress => {
        setModelDownloadProgress(progress)
        const downloaded = (progress.downloadedBytes / (1024 ** 3)).toFixed(2)
        const total = (progress.totalBytes / (1024 ** 3)).toFixed(2)
        setModelStoreMessage(`Downloading Qwen model: ${downloaded} / ${total} GB`)
      })
      const result = await downloadRecommendedOnDeviceModel()
      if (result.cancelled) {
        setModelStoreMessage('Model download cancelled.')
      } else if (result.model) {
        setModelStoreMessage(`Downloaded ${result.model.name}. The pinned source SHA-256 matched. Publisher signature verification is not provided.`)
      }
      await refreshOnDeviceModels()
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Model download failed.')
    } finally {
      await progressListener?.remove()
      setModelDownloadProgress(null)
      setModelStoreBusy(false)
    }
  }

  async function cancelRecommendedModelDownload() {
    try {
      await cancelOnDeviceModelDownload()
      setModelStoreMessage('Cancelling model download...')
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Could not cancel the model download.')
    }
  }

  async function removeOnDeviceModel(model: NovaStoredModel) {
    if (!window.confirm(`Delete ${model.name} from this phone? This cannot be undone.`)) return
    setModelStoreBusy(true)
    setModelStoreMessage('')
    try {
      await deleteOnDeviceModel(model.id)
      setModelStoreMessage('Model deleted from this phone.')
      await refreshOnDeviceModels()
    } catch (error) {
      setModelStoreMessage(error instanceof Error ? error.message : 'Could not delete the model.')
    } finally {
      setModelStoreBusy(false)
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

  async function connectGoogle() {
    try {
      const response = await apiFetch('/api/google/connect')
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Could not start Google sign-in.')
      setGoogleMessage('Finish signing in in the browser, then tap Refresh.')
      await openExternalUrl(payload.url)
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
      void refreshLocalModelStatus()
      void refreshOnDeviceModels()
    }
  }, [showSettings])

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

  // Android hardware back: the open panel closes first, and only a second
  // press on the main screen leaves the app. The native shell calls this.
  useEffect(() => {
    const handleBack = () => {
      if (showCamera) { setShowCamera(false); return true }
      if (showAttachments) { setShowAttachments(false); return true }
      if (selectedImage) { setSelectedImage(null); return true }
      if (selectedFiles.length) { setSelectedFiles([]); return true }
      if (showFullHistory) { setShowFullHistory(false); return true }
      if (showDraftHistory) { setShowDraftHistory(false); return true }
      if (showKnowledge) { setShowKnowledge(false); return true }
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
    showAttachments,
    selectedImage,
    selectedFiles,
    showFullHistory,
    showDraftHistory,
    showKnowledge,
    showSettings,
    showMenu,
    showActivity,
    showMemory,
    showReminders,
    showPermissions,
  ])

  const extras = (message: Message) => (
    <>
    {message.claimReviews?.length ? (
      <ClaimReviewPanel taskId={message.taskId} claims={message.claimReviews} />
    ) : null}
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
          <div className="rx-mode-switch" role="group" aria-label="Chat mode">
            <button
              type="button"
              className={chatMode === 'server' ? 'on' : ''}
              onClick={() => { automaticOfflineFallback.current = false; hasSavedChatMode.current = true; setChatMode('server') }}
              disabled={busy}
            >
              Online
            </button>
            <button
              type="button"
              className={chatMode === 'local' ? 'on' : ''}
              onClick={() => { automaticOfflineFallback.current = false; hasSavedChatMode.current = true; setChatMode('local') }}
              disabled={busy || !nativeInferenceStatus?.modelLoaded}
            >
              Phone
            </button>
          </div>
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
        <p className="rx-mode-note">
          {chatMode === 'local' ? 'Phone mode · processing stays on this device' : 'Online mode · internet connection required'}
        </p>
      </header>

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
          <button onClick={() => { setShowKnowledge(true); setShowMenu(false) }}>
            Reviewed Knowledge
          </button>
          <button onClick={() => { setShowDraftHistory(true); setShowMenu(false) }}>
            Outbound Action History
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
      {showKnowledge && (
        <div className="nova-knowledge-shell">
          <div className="chat-heading">
            <h3>Knowledge review</h3>
            <button className="panel-close" onClick={() => setShowKnowledge(false)}>×</button>
          </div>
          <ReviewedKnowledgePanel />
        </div>
      )}
      {showDraftHistory && (
        <div className="nova-knowledge-shell">
          <div className="chat-heading">
            <h3>Outbound action history</h3>
            <button className="panel-close" onClick={() => setShowDraftHistory(false)}>×</button>
          </div>
          <DraftHistoryPanel />
        </div>
      )}
      {showSettings && (
        <section className="settings-panel" role="dialog" aria-label="NOVA Settings">
          <div className="settings-heading">
            <div><h2>Settings</h2><p>Choose NOVA's intelligence engine.</p></div>
            <button className="panel-close" onClick={() => setShowSettings(false)}>×</button>
          </div>
          <div className="settings-token">
            <label htmlFor="nova-server-url">NOVA server URL</label>
            <input
              id="nova-server-url"
              type="url"
              inputMode="url"
              autoComplete="url"
              placeholder="https://your-nova-server.example"
              value={apiBaseUrlInput}
              onChange={event => {
                setApiBaseUrlInput(event.target.value)
                setApiBaseUrlMessage('')
              }}
            />
            <p>Set the reachable HTTPS address of your NOVA backend. Leave blank to use the build default. The server must be running and reachable from this phone.</p>
            <button
              type="button"
              onClick={() => {
                try {
                  setApiBaseUrl(apiBaseUrlInput)
                  setApiBaseUrlInput(getApiBaseUrl())
                  setApiBaseUrlMessage('Server URL saved. Checking connection...')
                  void refreshLocalModelStatus()
                  void refreshGoogle()
                } catch (error) {
                  setApiBaseUrlMessage(error instanceof Error ? error.message : 'Invalid server URL.')
                }
              }}
            >
              Save server URL
            </button>
            {apiBaseUrlMessage && <p role="status">{apiBaseUrlMessage}</p>}
          </div>
          <div className="settings-token">
            <label>Biometric lock</label>
            <p>Require fingerprint or device PIN to open NOVA.</p>
            <button
              type="button"
              onClick={async () => {
                const enabled = await isBiometricEnabled()
                const next = !enabled
                if (next) {
                  const ok = await biometricAuthenticate('NOVA', 'Confirm to enable lock')
                  if (!ok) return
                }
                await setBiometricEnabled(next)
                setBiometricEnabledState(next)
              }}
            >
              {biometricEnabledState ? 'Disable lock' : 'Enable lock'}
            </button>
          </div>
          <div className="settings-token">
            <label>In-app keys (chat, spoken replies and web search without a NOVA server)</label>
            <p>
              Leave the server URL blank to run these on the phone. Keys stay in this device's app
              storage and are sent only to Groq, Fish Audio and Tavily.
            </p>
            <input
              type="password"
              autoComplete="off"
              placeholder="Groq API key"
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
                  await Promise.all([
                    setDeviceKey('groq', inAppKeys.groq),
                    setDeviceKey('fish', inAppKeys.fish),
                    setDeviceKey('voice', inAppKeys.voice),
                    setDeviceKey('tavily', inAppKeys.tavily),
                  ])
                  setInAppKeysMessage('Keys saved securely on this phone.')
                } catch (error) {
                  setInAppKeysMessage(error instanceof Error ? error.message : 'Could not save provider keys.')
                }
              }}
            >
              Save in-app keys
            </button>
            {inAppKeysMessage && <p role="status">{inAppKeysMessage}</p>}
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
                setTokenSaveError('')
              }}
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await setApiToken(tokenInput.trim())
                  setTokenSaved(true)
                  setTokenSaveError('')
                } catch (error) {
                  setTokenSaved(false)
                  setTokenSaveError(error instanceof Error ? error.message : 'Could not save the access token.')
                }
              }}
            >
              {tokenSaved ? 'Saved' : 'Save token'}
            </button>
            {tokenSaveError && <p role="alert">{tokenSaveError}</p>}
          </div>
          <div className="settings-token">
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
            <div className="mode-option mode-active">
              <strong>Self-hosted · Local model</strong>
              <span>No paid AI-provider API key. The inference server must be reachable by NOVA's backend.</span>
              <p>
                {localModelStatus === null
                  ? 'Checking local model...'
                  : !localModelStatus.local
                    ? (localModelStatus.message || 'Local inference is not selected.')
                    : !localModelStatus.reachable
                      ? (localModelStatus.error || 'Local model endpoint is offline.')
                      : localModelStatus.modelAvailable === false
                        ? 'Endpoint connected, but the configured model was not found.'
                        : localModelStatus.modelAvailable === null
                          ? 'Endpoint connected. Model list is not available from this runtime.'
                          : `Connected · ${localModelStatus.configuredModel || 'local model'}`}
              </p>
              <button type="button" onClick={() => void refreshLocalModelStatus()}>Check local model</button>
            </div>
          </div>
          <div className="settings-mode">
            <div className="mode-option">
              <strong>Phone model library</strong>
              <span>Download a recommended open model directly into NOVA's private phone storage. No manual file picker is needed.</span>
              <p>
                {onDeviceModelStatus === null
                  ? 'Checking phone storage...'
                  : onDeviceModelStatus.storageAvailable
                    ? `${onDeviceModelStatus.modelCount} model(s) stored · ${(onDeviceModelStatus.availableBytes / (1024 ** 3)).toFixed(1)} GB free`
                    : onDeviceModelStatus.message}
              </p>
              <p>
                {nativeInferenceStatus?.runtimeAvailable
                  ? nativeInferenceStatus.modelLoaded
                    ? `llama.cpp ready · loaded model ${nativeInferenceStatus.activeModelId}`
                    : `llama.cpp ready · conservative phone mode · 2 CPU threads · 1,024 context. Thermal status: ${nativeInferenceStatus.thermalStatusName || 'not reported'}.`
                  : 'Native inference runtime is unavailable in this build. The model library can still store GGUF files.'}
              </p>
              <button type="button" onClick={() => void downloadRecommendedModelFile()} disabled={modelStoreBusy || !onDeviceModelStatus?.storageAvailable}>
                {modelStoreBusy ? 'Working...' : 'Download recommended Qwen model'}
              </button>
              {modelDownloadProgress && (
                <div className="settings-token">
                  <label>Model download progress</label>
                  <p>
                    {modelDownloadProgress.totalBytes > 0
                      ? modelDownloadProgress.percent.toFixed(1) + '% · ' +
                        (modelDownloadProgress.downloadedBytes / (1024 ** 3)).toFixed(2) + ' / ' +
                        (modelDownloadProgress.totalBytes / (1024 ** 3)).toFixed(2) + ' GB'
                      : 'Preparing secure download...'}
                  </p>
                  {typeof modelDownloadProgress.bytesPerSecond === 'number' && (
                    <p>
                      {modelDownloadProgress.bytesPerSecond >= 1024 * 1024
                        ? `${(modelDownloadProgress.bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`
                        : `${(modelDownloadProgress.bytesPerSecond / 1024).toFixed(0)} KB/s`}
                      {typeof modelDownloadProgress.remainingSeconds === 'number' && modelDownloadProgress.remainingSeconds >= 0
                        ? ' · about ' + Math.ceil(modelDownloadProgress.remainingSeconds / 60) + ' min remaining'
                        : ''}
                    </p>
                  )}
                  <button type="button" onClick={() => void cancelRecommendedModelDownload()}>Cancel download</button>
                </div>
              )}
              <button type="button" onClick={() => void importOnDeviceModelFile()} disabled={modelStoreBusy || !onDeviceModelStatus?.storageAvailable}>
                Import another GGUF file
              </button>
              <button type="button" onClick={() => void refreshOnDeviceModels()} disabled={modelStoreBusy}>Refresh models</button>
              {onDeviceModels.map(model => (
                <div className="settings-token" key={model.id}>
                  <label>{model.name}</label>
                  <p>{(model.sizeBytes / (1024 ** 3)).toFixed(2)} GB · Stored privately on this phone</p>
                  {model.source && <p>Source: {model.source}</p>}
                  {model.revision && <p>Immutable source revision: {model.revision}</p>}
                  {model.license && <p>License: {model.license}</p>}
                  {model.sha256 && <p>SHA-256: {model.sha256}</p>}
                  <p>
                    {model.sourceChecksumVerified
                      ? 'Source checksum: verified against pinned Hugging Face metadata.'
                      : 'Source checksum: not verified. This file has only a local SHA-256 fingerprint.'}
                    {' '}
                    {model.publisherSignatureVerified
                      ? 'Publisher signature: verified.'
                      : 'Publisher signature: not verified.'}
                  </p>
                  {nativeInferenceStatus?.runtimeAvailable && (
                    <button type="button" onClick={() => void loadLocalModel(model)} disabled={modelStoreBusy || localInferenceBusy}>
                      {nativeInferenceStatus.activeModelId === model.id ? 'Loaded for local inference' : 'Load for local inference'}
                    </button>
                  )}
                  <button type="button" onClick={() => void removeOnDeviceModel(model)} disabled={modelStoreBusy || nativeInferenceStatus?.activeModelId === model.id}>Delete model</button>
                </div>
              ))}
              {nativeInferenceStatus?.modelLoaded && (
                <div className="settings-token">
                  <label>Local model test · stays on this phone</label>
                  <textarea
                    value={localTestPrompt}
                    onChange={event => setLocalTestPrompt(event.target.value)}
                    rows={3}
                    maxLength={24000}
                    placeholder="Enter a prompt for the loaded local model"
                  />
                  <button type="button" onClick={() => void runLocalModelTest()} disabled={localInferenceBusy || !localTestPrompt.trim()}>
                    {localInferenceBusy ? 'Generating...' : 'Generate locally'}
                  </button>
                  {localInferenceBusy && <button type="button" onClick={() => void cancelLocalModelTest()}>Cancel generation</button>}
                  <button type="button" onClick={() => void unloadLocalModel()} disabled={localInferenceBusy}>Unload model from memory</button>
                  {localTestOutput && <pre className="settings-token">{localTestOutput}</pre>}
                </div>
              )}
              {modelStoreMessage && <p>{modelStoreMessage}</p>}
            </div>
          </div>

          <div className="settings-token">
            <label>Sentinel · on-device diagnostics</label>
            <p>Sentinel records app runtime errors on this phone only. It does not record chat messages, attachments, API keys, passwords or full stack traces.</p>
            <p>{sentinelEvents.length} diagnostic event(s) stored · maximum 100</p>
            <div className="settings-actions">
              <button type="button" onClick={() => setSentinelEvents(getSentinelEvents())}>Refresh diagnostics</button>
              <button type="button" onClick={() => {
                const report = {
                  product: 'NOVA Sentinel',
                  generatedAt: new Date().toISOString(),
                  events: getSentinelEvents(),
                }
                const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
                const url = URL.createObjectURL(blob)
                const link = document.createElement('a')
                link.href = url
                link.download = 'nova-sentinel-report.json'
                link.click()
                URL.revokeObjectURL(url)
              }}>Export report</button>
              <button type="button" onClick={() => {
                clearSentinelEvents()
                setSentinelEvents([])
              }}>Clear diagnostics</button>
            </div>
            {sentinelEvents.slice(-8).reverse().map(event => (
              <div key={event.id} className="mode-option">
                <strong>{event.kind.replace(/-/g, ' ')}</strong>
                <span>{new Date(event.time).toLocaleString()}</span>
                <p>{event.message}</p>
              </div>
            ))}
          </div>

        </section>
      )}

      <section
        className="rx-stage"
        ref={stageRef}
        onScroll={event => {
          const stage = event.currentTarget
          const scrolled = stage.scrollTop > 6
          if (scrolled === stageScrolledRef.current) return
          stageScrolledRef.current = scrolled
          stage.closest('.rx-app')?.classList.toggle('rx-scrolled', scrolled)
        }}
      >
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
                <header><i />NOVA // {liveReply ? 'RESPONDING' : 'PROCESSING'}</header>
                {liveReply ? (
                  <div className="rx-md rx-live">
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                      {formatMarkdown(liveReply)}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <p>{agentProgress || 'Working on your request...'}</p>
                )}
                {agentProgressSteps.length > 0 && (
                  <ol className="rx-progress-steps">
                    {agentProgressSteps.map((step, index) => (
                      <li key={`${index}-${step}`}>{step}</li>
                    ))}
                  </ol>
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
          <span>SERVER {backendStatus === 'online' ? 'CONNECTED' : backendStatus === 'local' ? 'LOCAL CORE' : backendStatus === 'offline' ? 'OFFLINE' : 'CHECKING'}</span>
          <span>MODE {chatMode === 'local' ? 'PHONE' : 'ONLINE'}</span>
          <span>WAKE {wakeWordActive ? 'READY' : 'OFF'}</span>
          {lastModel && <span className="rx-model">MODEL {lastModel}</span>}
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
          <button
            className="clear-chat"
            onClick={() => {
              clearMemories()
              setPendingMemoryActions([])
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

        <div className="activity-item">
          <label>
            <input
              type="checkbox"
              checked={memoryConsent}
              onChange={(event) => {
                const enabled = event.target.checked
                setMemoryConsent(enabled)
                localStorage.setItem('nova-memory-consent', enabled ? 'true' : 'false')
                if (!enabled) {
                  setPendingMemoryActions([])
                  setMemoryCloudConsent(false)
                  setMemoryPrivacyNotice('')
                }
              }}
            />
            Allow NOVA to suggest memories from conversations
          </label>
          <small>Off by default. Selected eligible user messages and existing memory notes may be sent to the configured memory model for suggestions. Suggestions are not saved until you approve each one. This is not model training.</small>
          <label>
            <input type="checkbox" checked={memoryCloudConsent} onChange={event => { setMemoryCloudConsent(event.target.checked); setMemoryPrivacyNotice('') }} />
            Separately allow cloud processing if the configured memory model is cloud-hosted
          </label>
          <small>This permission is off by default. It is required for Groq and for any Ollama endpoint that is not on the NOVA server's loopback interface.</small>
          {memoryPrivacyNotice && <p role="status">{memoryPrivacyNotice}</p>}
        </div>

        {pendingMemoryActions.length > 0 && (
          <div className="activity-item">
            <strong>Memory suggestions awaiting approval</strong>
            {pendingMemoryActions.map((action, index) => (
              <div key={action.id || `new-${index}`}>
                <span>{action.type === 'update' ? 'Update: ' : 'Save: '}{action.content}</span>
                <button
                  className="clear-chat"
                  onClick={() => {
                    try {
                      if (action.type === 'add') saveMemory(action.content)
                      if (action.type === 'update' && action.id) updateMemory(action.id, action.content)
                      setPendingMemoryActions(current => current.filter((_, itemIndex) => itemIndex !== index))
                      refreshMemories()
                    } catch (error) {
                      console.warn('Memory approval failed:', error)
                    }
                  }}
                >
                  Approve
                </button>
                <button
                  className="clear-chat"
                  onClick={() => setPendingMemoryActions(current => current.filter((_, itemIndex) => itemIndex !== index))}
                >
                  Discard
                </button>
              </div>
            ))}
          </div>
        )}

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
            disabled={!reminderText.trim() || !reminderTime}
            onClick={async () => {
              const when = new Date(reminderTime).getTime()
              if (!Number.isFinite(when) || when <= Date.now()) return
              let id = 0
              do {
                id = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff
              } while (!id || reminders.some(reminder => reminder.id === id))
              try {
                await scheduleReminder(id, when, 'NOVA reminder', reminderText.trim())
                const next = [...reminders, { id, text: reminderText.trim(), when }]
                setReminders(next)
                setReminderNotice('Reminder scheduled. Android will deliver it in the background.')
                setReminderText('')
                setReminderTime('')
              } catch (error) {
                setReminderNotice(error instanceof Error ? error.message : 'Could not schedule the reminder. Check notification permission.')
              }
            }}
          >
            Schedule
          </button>
        </div>
        {reminderNotice && <p role="status">{reminderNotice}</p>}
        {reminders.length === 0 ? (
          <p>No reminders yet.</p>
        ) : (
          reminders.map(reminder => (
            <div className="activity-item" key={reminder.id}>
              <span>{reminder.text}</span>
              <small>{new Date(reminder.when).toLocaleString()}</small>
              <button className="clear-chat" onClick={async () => {
                try {
                  await cancelReminder(reminder.id)
                  setReminders(current => current.filter(item => item.id !== reminder.id))
                  setReminderNotice('Reminder cancelled.')
                } catch (error) {
                  setReminderNotice(error instanceof Error ? error.message : 'Could not cancel the reminder.')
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
          disabled={!input.trim() && !selectedImage && !selectedFiles.length}
        >
          {busy ? '...' : 'Send'}
        </button>
      </form>
      {appLocked && (
        <div className="rx-scrim" style={{ zIndex: 9999 }}>
          <section className="activity-panel" style={{ margin: 'auto', maxWidth: 320 }}>
            <h3>NOVA is locked</h3>
            <p>Use your fingerprint or device PIN to unlock.</p>
            <button className="clear-chat" onClick={() => void biometricAuthenticate('NOVA', 'Unlock NOVA').then(ok => { if (ok) setAppLocked(false) })}>
              Unlock
            </button>
          </section>
        </div>
      )}
    </main>
  )
}
