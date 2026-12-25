import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { localRoute } from '../src/core/localApi.ts'

const frontendFiles = [
  'src/App.tsx',
  'src/components/DraftHistoryPanel.tsx',
  'src/components/PhoneActionHistoryPanel.tsx',
  'src/services/agentActions.ts',
  'src/services/deviceActions.ts',
  'src/services/fishAudioService.ts',
]
const discovered = new Set()
for (const path of frontendFiles) {
  const source = await readFile(new URL('../' + path, import.meta.url), 'utf8')
  const pattern = /apiFetch\s*\(\s*(?:'([^']+)'|"([^"]+)"|`([^`]+)`)/g
  for (const match of source.matchAll(pattern)) {
    const route = match[1] || match[2] || match[3]
    if (route?.startsWith('/api/')) discovered.add(route.replace(/\$\{[^}]+\}/g, ':param'))
  }
}

const supported = [
  '/api/status',
  '/api/weather',
  '/api/search',
  '/api/agent',
  '/api/agent/tasks/:param',
  '/api/agent/tasks/:param/cancel',
  '/api/drafts/history?limit=100',
  '/api/phone-actions/history?limit=100',
  '/api/phone-actions/history',
  '/api/approve',
  '/api/cancel',
  '/api/phone-action/progress',
  '/api/phone-action/authorize',
  '/api/tts',
]
assert.deepEqual([...discovered].sort(), [...supported].sort(),
  'every frontend apiFetch call must be in the reviewed phone-only route inventory')

const deps = {
  fetchImpl: async () => { throw new Error('unsupported route must not make a network request') },
  keys: { fish: '', tavily: '', voice: '', groq: '' },
  now: () => 1000,
}
assert.equal((await localRoute('/api/status', {}, deps, 'GET')).json.core, 'in-app')
assert.equal((await localRoute('/api/google/status', {}, deps, 'GET')), null,
  'unimplemented routes must remain explicit 501s at the API boundary')

const facade = await readFile(new URL('../src/services/api.ts', import.meta.url), 'utf8')
assert.match(facade, /handleLocalRequest\(endpoint, options\)/)
assert.doesNotMatch(facade, /fetch\s*\(\s*(?:endpoint|apiUrl|baseUrl)/,
  'the phone-only API facade must not silently fall back to a remote NOVA server')

console.log('NOVA phone-only API route audit passed.')
