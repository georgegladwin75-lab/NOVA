const NOVA_KEYS = [
  'nova-chat',
  'nova-memory',
  'nova-settings',
]

const MAX_STORAGE_BYTES = 100 * 1024 * 1024

export async function getStorageInfo() {
  let novaUsage = 0

  for (const key of NOVA_KEYS) {
    const value = localStorage.getItem(key) || ''
    novaUsage += (key.length + value.length) * 2
  }

  let browserUsage = 0
  let browserQuota = 0

  if (navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate()
    browserUsage = estimate.usage || 0
    browserQuota = estimate.quota || 0
  }

  return {
    novaUsageBytes: novaUsage,
    novaUsageMB: Number((novaUsage / 1024 / 1024).toFixed(2)),
    browserUsageMB: Number((browserUsage / 1024 / 1024).toFixed(2)),
    browserQuotaMB: Number((browserQuota / 1024 / 1024).toFixed(2)),
    maxStorageBytes: MAX_STORAGE_BYTES,
    limitReached: novaUsage >= MAX_STORAGE_BYTES,
  }
}

export function clearNOVAStorage() {
  for (const key of NOVA_KEYS) {
    localStorage.removeItem(key)
  }
}