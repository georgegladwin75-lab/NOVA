import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export type NovaStoredModel = {
  id: string
  name: string
  sizeBytes: number
  modifiedAt?: number
  sha256?: string
  source?: string
  license?: string
  revision?: string
  sourceChecksumVerified?: boolean
  publisherSignatureVerified?: boolean
}

type ModelStoreStatus = {
  storageAvailable: boolean
  availableBytes: number
  modelCount: number
  runtimeAvailable: boolean
  runtime: string
  message: string
}

type ImportResult = { cancelled: boolean; model?: NovaStoredModel }
export type ModelDownloadProgress = { downloadedBytes: number; totalBytes: number; percent: number; bytesPerSecond?: number; remainingSeconds?: number }

interface NovaModelStorePlugin {
  getStatus(): Promise<ModelStoreStatus>
  listModels(): Promise<{ models: NovaStoredModel[] }>
  importModel(): Promise<ImportResult>
  downloadRecommendedModel(): Promise<ImportResult>
  cancelModelDownload(): Promise<{ cancelling: boolean }>
  addListener(eventName: 'modelDownloadProgress', listenerFunc: (progress: ModelDownloadProgress) => void): Promise<PluginListenerHandle>
  deleteModel(options: { id: string }): Promise<{ deleted: boolean }>
}

const nativeStore = registerPlugin<NovaModelStorePlugin>('NovaModelStore')

const unavailableStatus: ModelStoreStatus = {
  storageAvailable: false,
  availableBytes: 0,
  modelCount: 0,
  runtimeAvailable: false,
  runtime: 'unavailable',
  message: 'Native model storage is available only in the NOVA Android app.',
}

export async function getOnDeviceModelStatus(): Promise<ModelStoreStatus> {
  if (!Capacitor.isNativePlatform()) return unavailableStatus
  return nativeStore.getStatus()
}

export async function listOnDeviceModels(): Promise<NovaStoredModel[]> {
  if (!Capacitor.isNativePlatform()) return []
  const result = await nativeStore.listModels()
  return Array.isArray(result.models) ? result.models : []
}

export async function importOnDeviceModel(): Promise<ImportResult> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Importing on-device models requires the NOVA Android app.')
  }
  return nativeStore.importModel()
}

export async function deleteOnDeviceModel(id: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Managing on-device models requires the NOVA Android app.')
  }
  await nativeStore.deleteModel({ id })
}

export async function downloadRecommendedOnDeviceModel(): Promise<ImportResult> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Downloading on-device models requires the NOVA Android app.')
  }
  return nativeStore.downloadRecommendedModel()
}

export async function cancelOnDeviceModelDownload(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await nativeStore.cancelModelDownload()
}

export async function addModelDownloadProgressListener(
  listener: (progress: ModelDownloadProgress) => void
): Promise<PluginListenerHandle | null> {
  if (!Capacitor.isNativePlatform()) return null
  return nativeStore.addListener('modelDownloadProgress', listener)
}


export type NativeInferenceStatus = {
  runtimeAvailable: boolean
  runtime: string
  modelLoaded: boolean
  activeModelId: string
  contextSize: number
  maxContextSize: number
  thermalStatus?: number
  thermalStatusName?: string
  recommendedThreads?: number
  message: string
}

interface NovaInferencePlugin {
  getRuntimeStatus(): Promise<NativeInferenceStatus>
  loadModel(options: { id: string; contextSize?: number; threads?: number }): Promise<{ loaded: boolean; modelId: string; contextSize: number; threads: number }>
  generate(options: { prompt: string; maxTokens?: number }): Promise<{ text: string; cancelled: boolean }>
  cancelGeneration(): Promise<{ cancelling: boolean }>
  unloadModel(): Promise<{ unloaded: boolean }>
}

const nativeInference = registerPlugin<NovaInferencePlugin>('NovaInference')

export async function getNativeInferenceStatus(): Promise<NativeInferenceStatus> {
  if (!Capacitor.isNativePlatform()) {
    return { runtimeAvailable: false, runtime: 'unavailable', modelLoaded: false, activeModelId: '', contextSize: 0, maxContextSize: 0, message: 'Local inference is available in the Android app only.' }
  }
  return nativeInference.getRuntimeStatus()
}

export async function loadNativeModel(id: string, contextSize = 1024, threads = 2): Promise<void> {
  if (!Capacitor.isNativePlatform()) throw new Error('Local inference requires the NOVA Android app.')
  await nativeInference.loadModel({ id, contextSize, threads })
}

export async function generateNativeResponse(prompt: string, maxTokens = 160): Promise<string> {
  if (!Capacitor.isNativePlatform()) throw new Error('Local inference requires the NOVA Android app.')
  const result = await nativeInference.generate({ prompt, maxTokens })
  if (result.cancelled) throw new Error('Generation was cancelled.')
  return result.text
}

export async function cancelNativeGeneration(): Promise<void> {
  if (Capacitor.isNativePlatform()) await nativeInference.cancelGeneration()
}

export async function unloadNativeModel(): Promise<void> {
  if (Capacitor.isNativePlatform()) await nativeInference.unloadModel()
}
