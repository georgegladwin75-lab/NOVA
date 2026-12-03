import { Capacitor, registerPlugin } from '@capacitor/core'

export type NovaStoredModel = {
  id: string
  name: string
  sizeBytes: number
  modifiedAt?: number
  sha256?: string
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

interface NovaModelStorePlugin {
  getStatus(): Promise<ModelStoreStatus>
  listModels(): Promise<{ models: NovaStoredModel[] }>
  importModel(): Promise<ImportResult>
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
