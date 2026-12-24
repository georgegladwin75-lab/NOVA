import assert from 'node:assert/strict'
import { clearSentinelEvents, getSentinelEvents, installSentinelRuntimeMonitor, recordSentinelEvent } from '../src/core/sentinel.ts'

const values = new Map()
globalThis.localStorage = {
  getItem: key => values.has(key) ? values.get(key) : null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: key => values.delete(key),
}

clearSentinelEvents()
recordSentinelEvent('runtime-error', new Error('Request failed https://private.example/path?token=abc Bearer secret-value api_key=hidden'))
let events = getSentinelEvents()
assert.equal(events.length, 1)
assert.equal(events[0].kind, 'runtime-error')
assert.doesNotMatch(events[0].message, /private\.example|secret-value|hidden|token=abc/)
assert.match(events[0].message, /\[URL\]/)
assert.match(events[0].message, /REDACTED/)

for (let index = 0; index < 125; index += 1) recordSentinelEvent('app-diagnostic', `event ${index}`)
events = getSentinelEvents()
assert.equal(events.length, 100, 'diagnostics are bounded')
assert.equal(events.at(-1).message, 'event 124')

values.set('nova-sentinel-events', '{invalid json')
assert.deepEqual(getSentinelEvents(), [], 'corrupt storage is safely ignored')
clearSentinelEvents()
assert.equal(getSentinelEvents().length, 0)

// Installation is safe in non-browser environments.
const originalWindow = globalThis.window
const originalDocument = globalThis.document
delete globalThis.window
delete globalThis.document
assert.doesNotThrow(() => installSentinelRuntimeMonitor())

// Browser lifecycle events are captured so a report can show whether the WebView
// was backgrounded or restored around a reported blank-screen incident.
const listeners = new Map()
globalThis.window = {
  addEventListener: (name, callback) => listeners.set(name, callback),
}
globalThis.document = {
  visibilityState: 'hidden',
  addEventListener: (name, callback) => listeners.set(`document:${name}`, callback),
}
installSentinelRuntimeMonitor()
listeners.get('pagehide')({ persisted: true })
listeners.get('pageshow')({ persisted: false })
listeners.get('document:visibilitychange')()
const lifecycleEvents = getSentinelEvents()
assert.ok(lifecycleEvents.some(event => event.message.includes('pagehide; persisted=true')))
assert.ok(lifecycleEvents.some(event => event.message.includes('pageshow; persisted=false')))
assert.ok(lifecycleEvents.some(event => event.message.includes('visibility: hidden')))

if (originalWindow !== undefined) globalThis.window = originalWindow
else delete globalThis.window
if (originalDocument !== undefined) globalThis.document = originalDocument
else delete globalThis.document

console.log('NOVA Sentinel tests passed')
