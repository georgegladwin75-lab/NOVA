import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export type NovaStoredModel = {
  id: string
  name: string
  sizeBytes: number
  modifiedAt?: number
  sha256?: string
  source?: string
  license?: string
  publisherChecksumVerified?: boolean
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
export type ModelDownloadProgress = { downloadedBytes: number; totalBytes: number; percent: number }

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
