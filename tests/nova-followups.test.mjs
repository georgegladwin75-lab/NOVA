import assert from 'node:assert/strict'

class MemoryStorage {
  constructor() { this.data = new Map() }
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null }
  setItem(key, value) { this.data.set(key, String(value)) }
  removeItem(key) { this.data.delete(key) }
  clear() { this.data.clear() }
}

globalThis.localStorage = new MemoryStorage()
globalThis.sessionStorage = new MemoryStorage()
globalThis.window = globalThis
globalThis.location = { search: '?shared=hello%20world' }

const kb = await import('../src/services/knowledgeBase.ts')
const vault = await import('../src/services/privacyVault.ts')
const audit = await import('../src/services/auditLog.ts')
const plugins = await import('../src/services/pluginPacks.ts')
const sandbox = await import('../src/services/codeSandbox.ts')
const shared = await import('../src/services/sharedContext.ts')

const entry = kb.addEntry('Server notes', 'The staging server uses port 8080.')
assert.equal(kb.loadEntries().length, 1)
const hits = kb.searchKB('staging port')
assert.equal(hits.length, 1)
assert.equal(hits[0].id, entry.id)
assert.ok(hits[0].snippet.length > 0)
kb.deleteEntry(entry.id)
assert.equal(kb.loadEntries().length, 0)

assert.equal(vault.redact('mail me at a@b.com or +1 555 123 4567'), 'mail me at [email] or [phone]')
await vault.saveSecret('token', 'super-secret', 'pw')
assert.equal(await vault.getSecret('token', 'pw'), 'super-secret')
assert.equal(await vault.getSecret('token', 'wrong'), null)

audit.logEvent('tool', 'run_code()')
assert.equal(audit.recentEvents(5).length, 1)
audit.clearAudit()
assert.equal(audit.recentEvents(5).length, 0)

const pack = plugins.installPack(JSON.stringify({ name: 'Test pack', prompts: ['hi'], tools: ['run_code'] }))
assert.equal(pack.name, 'Test pack')
assert.equal(plugins.listPacks().length, 1)
plugins.removePack(pack.id)
assert.equal(plugins.listPacks().length, 0)

assert.equal(sandbox.runExpression('2 + 3 * 4'), 14)
assert.equal(sandbox.runExpression('sqrt(16) + max(1, 2)'), 6)
assert.throws(() => sandbox.runExpression('alert(1)'), /Unknown function/)

assert.equal(shared.captureSharedContext(), 'hello world')
assert.equal(shared.consumeSharedContext(), 'hello world')
assert.equal(shared.consumeSharedContext(), '')

console.log('NOVA follow-up feature tests passed.')

const reminderService = await import('../src/services/reminderService.ts')
const followUps = await import('../src/services/followUpService.ts')
const dueAt = Date.now() + 60_000
const followUp = followUps.createFollowUp({ title: 'Check project build', dueAt, context: 'Wait for CI', reminderId: 'r-test' })
assert.equal(followUps.listFollowUps().length, 1)
assert.equal(followUps.listFollowUps()[0].context, 'Wait for CI')
assert.equal(followUps.completeFollowUp(followUp.id), true)
assert.equal(followUps.listFollowUps()[0].status, 'completed')
assert.equal(followUps.completeFollowUp(followUp.id), false)
assert.equal(followUps.removeFollowUp(followUp.id), true)
assert.equal(followUps.listFollowUps().length, 0)
assert.throws(() => followUps.createFollowUp({ title: '', dueAt, reminderId: 'x' }), /title/)
assert.throws(() => followUps.createFollowUp({ title: 'Past', dueAt: Date.now() - 1, reminderId: 'x' }), /future/)

// Proactive prioritisation: overdue first, due next, upcoming last; no duplicate
// reminder cards, completed items, or distant future items.
const now = Date.now()
const due = followUps.createFollowUp({ title: 'Due task', dueAt: now + 20_000, reminderId: 'r-due' })
const overdue = {
  id: 'fu-overdue-fixture', title: 'Overdue task', dueAt: now - 120_000,
  context: '', status: 'open', reminderId: 'r-overdue', createdAt: now - 180_000
}
const duplicate = {
  ...due, id: 'fu-duplicate-fixture', title: 'Duplicate reminder entry',
  dueAt: now + 30_000
}
const distant = {
  ...due, id: 'fu-distant-fixture', title: 'Tomorrow plus',
  dueAt: now + 48 * 60 * 60 * 1000, reminderId: 'r-later'
}
// Seed persisted historical records directly: the public creation API correctly
// rejects past deadlines, while imported/previously scheduled records can age.
localStorage.setItem('nova-follow-ups', JSON.stringify([overdue, due, duplicate, distant]))
const overview = followUps.getFollowUpOverview(now)
assert.equal(overview.overdue, 1)
assert.equal(overview.due, 1)
assert.equal(overview.upcoming, 0)
assert.deepEqual(overview.items.map(item => item.id), [overdue.id, due.id])
assert.equal(overview.items[0].priority, 'overdue')
assert.equal(overview.items[1].priority, 'due')
followUps.completeFollowUp(overdue.id)
assert.equal(followUps.getFollowUpOverview(now).overdue, 0)
assert.equal(followUps.getFollowUpOverview(now).items.length, 1)

console.log('NOVA follow-up prioritisation tests passed.')

const nativeReminder = { id: 'r-native-test', title: 'Test notification', when: Date.now() - 1000, fired: false, delivery: 'native' }
const nativeId = reminderService.getNativeReminderId(nativeReminder.id)
const blockedState = reminderService.reconcileNativeReminderStates([nativeReminder], [], [nativeId], Date.now())
assert.equal(blockedState[0].fired, false, 'blocked notification must not be marked delivered')
assert.equal(blockedState[0].deliveryStatus, 'blocked')
const unconfirmedState = reminderService.reconcileNativeReminderStates([nativeReminder], [], [], Date.now())
assert.equal(unconfirmedState[0].fired, false, 'missing Android alarm token must not be treated as proof of delivery')
assert.equal(unconfirmedState[0].deliveryStatus, 'unknown')
const pendingState = reminderService.reconcileNativeReminderStates([nativeReminder], [nativeId], [], Date.now())
assert.equal(pendingState[0].fired, false)
assert.equal(pendingState[0].deliveryStatus, 'scheduled')
console.log('NOVA native reminder delivery reconciliation tests passed.')
