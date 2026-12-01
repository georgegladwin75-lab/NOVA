import { Capacitor, registerPlugin } from '@capacitor/core'

export type PhoneServerStatus = {
  running: boolean
  listenerEnabled: boolean
}

type NativePhoneServer = {
  start(): Promise<{ started: boolean; listenerEnabled: boolean }>
  stop(): Promise<{ stopped: boolean }>
  status(): Promise<PhoneServerStatus>
}

const NativePlugin = registerPlugin<NativePhoneServer>('NovaPhoneServer')

function requireAndroid() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    throw new Error('NOVA phone-server mode is currently available only in the Android app.')
  }
}

export async function getPhoneServerStatus(): Promise<PhoneServerStatus> {
  requireAndroid()
  return NativePlugin.status()
}

export async function startPhoneServer() {
  requireAndroid()
  return NativePlugin.start()
}

export async function stopPhoneServer() {
  requireAndroid()
  return NativePlugin.stop()
}
