import { Capacitor, registerPlugin } from '@capacitor/core'

export type OfflineMessage = {
  role: 'user' | 'assistant'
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
  _messages: OfflineMessage[],
  signal?: AbortSignal,
): Promise<{ reply: string; model: string }> {
  if (signal?.aborted) {
    throw new DOMException('Request cancelled.', 'AbortError')
  }

  throw new Error(
    'Native Dhīr text generation is not implemented yet. Please use Online mode until inference is connected.'
  )
}
