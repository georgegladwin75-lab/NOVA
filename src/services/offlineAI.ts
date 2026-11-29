import { Capacitor, registerPlugin } from '@capacitor/core'

export type OfflineMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export type NativeOfflineStatus = {
  nativeLibraryLoaded: boolean
  modelLoaded: boolean
  modelImported: boolean
  modelSizeBytes: number
  buildInfo: string
}

interface NativeOfflinePlugin {
  getNativeStatus(): Promise<NativeOfflineStatus>
  pickModel(): Promise<{
    success: boolean
    name: string
    sizeBytes: number
  }>
  loadModel(): Promise<{
    loaded: boolean
    message: string
  }>
  generate(
    messages: OfflineMessage[],
    maxTokens?: number,
  ): Promise<{
    reply: string
    model: string
  }>
  cancelGeneration(): Promise<void>
  unloadModel(): Promise<void>
}

const NativeOfflineAI =
  registerPlugin<NativeOfflinePlugin>('NovaOfflineAI')

export async function getOfflineAIStatus(): Promise<NativeOfflineStatus> {
  if (!Capacitor.isNativePlatform()) {
    return {
      nativeLibraryLoaded: false,
      modelLoaded: false,
      modelImported: false,
      modelSizeBytes: 0,
      buildInfo: 'Android app required.',
    }
  }

  return NativeOfflineAI.getNativeStatus()
}

export async function checkOfflineAI(): Promise<boolean> {
  const status = await getOfflineAIStatus()
  return status.nativeLibraryLoaded && status.modelLoaded
}

export async function importOfflineModel() {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Model import requires the NOVA Android app.')
  }

  return NativeOfflineAI.pickModel()
}

export async function loadOfflineModel() {
  return NativeOfflineAI.loadModel()
}

export async function unloadOfflineModel() {
  return NativeOfflineAI.unloadModel()
}

export async function chatOfflineAI(
  messages: OfflineMessage[],
  signal?: AbortSignal,
): Promise<{ reply: string; model: string }> {
  if (signal?.aborted) {
    throw new DOMException('Request cancelled.', 'AbortError')
  }

  if (!Capacitor.isNativePlatform()) {
    throw new Error('Offline Dhīr chat requires the NOVA Android app.')
  }

  if (!messages.length) {
    throw new Error('Add a message before starting an offline chat.')
  }

  const cancel = () => {
    void NativeOfflineAI.cancelGeneration().catch(() => {})
  }
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) {
    cancel()
    throw new DOMException('Request cancelled.', 'AbortError')
  }

  try {
    const result = await NativeOfflineAI.generate(messages, 256)
    if (signal?.aborted) {
      throw new DOMException('Request cancelled.', 'AbortError')
    }
    return result
  } catch (error) {
    if (signal?.aborted) {
      throw new DOMException('Request cancelled.', 'AbortError')
    }
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
