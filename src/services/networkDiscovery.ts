import { Capacitor, registerPlugin } from '@capacitor/core'

export type DiscoveredNovaServer = {
  name: string
  host: string
  httpsPort: number
  url: string
}

interface NativeNetworkPlugin {
  discoverServers(): Promise<{ servers: DiscoveredNovaServer[] }>
}

const NativeNetwork = registerPlugin<NativeNetworkPlugin>('NovaNetwork')

export async function discoverLocalServers(): Promise<DiscoveredNovaServer[]> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Wi-Fi discovery requires the NOVA Android app.')
  }
  const result = await NativeNetwork.discoverServers()
  return Array.isArray(result.servers) ? result.servers.slice(0, 20) : []
}
