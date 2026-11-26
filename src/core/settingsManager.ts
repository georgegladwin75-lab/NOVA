export type NOVASettings = {
  language: 'en' | 'ml'
  voiceEnabled: boolean
  darkMode: boolean
}

const SETTINGS_KEY = 'nova-settings'

const DEFAULT_SETTINGS: NOVASettings = {
  language: 'en',
  voiceEnabled: true,
  darkMode: true,
}

export function getSettings(): NOVASettings {
  try {
    const saved = localStorage.getItem(SETTINGS_KEY)
    if (saved) {
      const { aiMode: _legacyMode, ...cleanSaved } = JSON.parse(saved)
      const settings: NOVASettings = {
        ...DEFAULT_SETTINGS,
        ...cleanSaved,
      }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
      return settings
    }
  } catch {
    console.warn('[NOVA] Could not load settings.')
  }

  return { ...DEFAULT_SETTINGS }
}

export function updateSettings(
  updates: Partial<NOVASettings>,
): NOVASettings {
  const settings = {
    ...getSettings(),
    ...updates,
  }

  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  return settings
}

export function resetSettings(): NOVASettings {
  localStorage.removeItem(SETTINGS_KEY)
  return { ...DEFAULT_SETTINGS }
}
