export type Platform = 'android' | 'pc' | 'web'

export const NOVA_CONFIG = {
  name: 'NOVA',
  version: '1.0.0',
  supportedPlatforms: ['android', 'pc', 'web'] as Platform[],
  language: {
    default: 'en',
    supported: ['en', 'ml'],
  },
  storage: {
    chat: 'nova-chat',
    memory: 'nova-memory',
    settings: 'nova-settings',
  },
  security: {
    requireConfirmationForSensitiveActions: true,
  },
}
