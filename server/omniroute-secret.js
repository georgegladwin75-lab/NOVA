let apiKey = ''

export function setOmniRouteKey(value) {
  if (typeof value !== 'string' || value.length < 16 || value.length > 8192) {
    throw new Error('Invalid OmniRoute credential')
  }
  apiKey = value
}

export function getOmniRouteKey() {
  return apiKey
}

export function hasOmniRouteKey() {
  return apiKey.length > 0
}
