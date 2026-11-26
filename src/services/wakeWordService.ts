import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from '@capacitor/core'

type WakeWordEvent = {
  keyword: string
  timestamp: number
}

type WakeWordError = {
  message: string
}

interface NovaWakeWordPlugin {
  start(): Promise<{ active: boolean; engine: string }>
  stop(): Promise<void>
  addListener(
    eventName: 'wakeWordDetected',
    listener: (event: WakeWordEvent) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'wakeWordError',
    listener: (event: WakeWordError) => void,
  ): Promise<PluginListenerHandle>
}

const nativeWakeWord = registerPlugin<NovaWakeWordPlugin>('NovaWakeWord')

let operationQueue: Promise<unknown> = Promise.resolve()

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const next = operationQueue.then(operation, operation)
  operationQueue = next.catch(() => undefined)
  return next
}

export function isWakeWordSupported(): boolean {
  return Capacitor.isNativePlatform()
}

export function startWakeWord(): Promise<boolean> {
  if (!isWakeWordSupported()) return Promise.resolve(false)

  return serialize(async () => {
    const result = await nativeWakeWord.start()
    return result.active === true
  })
}

export function stopWakeWord(): Promise<void> {
  if (!isWakeWordSupported()) return Promise.resolve()

  return serialize(async () => {
    await nativeWakeWord.stop()
  })
}

export function addWakeWordListener(
  listener: (event: WakeWordEvent) => void,
): Promise<PluginListenerHandle | null> {
  if (!isWakeWordSupported()) return Promise.resolve(null)
  return nativeWakeWord.addListener('wakeWordDetected', listener)
}

export function addWakeWordErrorListener(
  listener: (event: WakeWordError) => void,
): Promise<PluginListenerHandle | null> {
  if (!isWakeWordSupported()) return Promise.resolve(null)
  return nativeWakeWord.addListener('wakeWordError', listener)
}
