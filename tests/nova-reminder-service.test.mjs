import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-reminder-service-'))
const sourceRoot = path.resolve('src/services')

class MemoryStorage {
  constructor() { this.data = new Map() }
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null }
  setItem(key, value) { this.data.set(key, String(value)) }
  removeItem(key) { this.data.delete(key) }
}
globalThis.window = globalThis
globalThis.localStorage = new MemoryStorage()
globalThis.Notification = function Notification() {}
globalThis.Notification.permission = 'granted'
globalThis.Notification.requestPermission = async () => 'granted'

try {
  const text = await fs.readFile(path.join(sourceRoot, 'reminderService.ts'), 'utf8')
  const result = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 }
  })
  await fs.writeFile(path.join(directory, 'reminderService.js'), result.outputText)

  const { scheduleReminder, loadReminders, cancelReminder, armReminder, reconcileNativeReminderStates, getNativeReminderId } = await import(pathToFileURL(path.join(directory, 'reminderService.js')))

  // Older app builds stored reminders as numeric ids and a "text" field.
  localStorage.setItem('nova-reminders', JSON.stringify([
    { id: 12345, text: 'Legacy reminder', when: Date.now() + 120_000 }
  ]))
  const migrated = loadReminders()
  assert.equal(migrated.length, 1)
  assert.equal(migrated[0].id, 'legacy-12345')
  assert.equal(migrated[0].title, 'Legacy reminder')
  assert.equal(JSON.parse(localStorage.getItem('nova-reminders'))[0].title, 'Legacy reminder')
  cancelReminder(migrated[0].id)

  // Android delivery must succeed before the reminder is persisted as scheduled.
  const { scheduleReminderWithDelivery } = await import(pathToFileURL(path.join(directory, 'reminderService.js')))
  let deliveryArgs
  const delivered = await scheduleReminderWithDelivery('Medicine', Date.now() + 90_000, async (...args) => { deliveryArgs = args; return true })
  assert.equal(deliveryArgs[1], delivered.when)
  assert.equal(deliveryArgs[2], 'NOVA reminder')
  assert.equal(deliveryArgs[3], 'Medicine')
  assert.equal(delivered.exact, true)
  assert.equal(loadReminders().some(item => item.id === delivered.id), true)
  assert.equal(loadReminders().find(item => item.id === delivered.id).delivery, 'native')
  cancelReminder(delivered.id)

  const beforeRejectedDelivery = loadReminders().length
  await assert.rejects(
    scheduleReminderWithDelivery('Rejected', Date.now() + 90_000, async () => { throw new Error('Notification permission denied') }),
    /Notification permission denied/,
  )
  assert.equal(loadReminders().length, beforeRejectedDelivery)

  const reminder = scheduleReminder('Tea', Date.now() + 60_000)
  assert.equal(reminder.title, 'Tea')
  assert.equal(loadReminders().length, 1)
  assert.equal(loadReminders()[0].id, reminder.id)

  cancelReminder(reminder.id)
  assert.equal(loadReminders().length, 0)

  const past = scheduleReminder('Past', Date.now() - 1000)
  // Past reminder should be marked fired.
  assert.equal(loadReminders()[0].fired, true)

  // A missing Android alarm token is ambiguous, not proof of delivery.
  const nativeId = 'r-test-native-reminder'
  const nativeReminder = {
    id: nativeId,
    title: 'Native test',
    when: Date.now() - 10_000,
    fired: false,
    delivery: 'native',
    deliveryStatus: 'scheduled'
  }
  const unknown = reconcileNativeReminderStates([nativeReminder], [], [], Date.now())
  assert.equal(unknown[0].fired, false)
  assert.equal(unknown[0].deliveryStatus, 'unknown')

  const confirmedBlocked = reconcileNativeReminderStates([nativeReminder], [], [getNativeReminderId(nativeId)], Date.now())
  assert.equal(confirmedBlocked[0].deliveryStatus, 'blocked')
  assert.equal(confirmedBlocked[0].fired, false)

  const confirmedPending = reconcileNativeReminderStates([nativeReminder], [getNativeReminderId(nativeId)], [], Date.now())
  assert.equal(confirmedPending[0].deliveryStatus, 'scheduled')
  assert.equal(confirmedPending[0].fired, false)

  // The in-app agent must only persist reminders after Android accepts delivery.
  const agentSource = await fs.readFile(path.resolve('src/core/inAppAgent.ts'), 'utf8')
  const scheduleBlock = agentSource.match(/if \(name === 'schedule_reminder'\) \{([\s\S]*?)\n  \}/)?.[1] || ''
  assert.match(text, /reminder\.delivery === 'native'/, 'native reminders must not also arm the WebView notification timer')
  assert.match(scheduleBlock, /scheduleReminderWithDelivery/,
    'agent reminder scheduling must use the Android-first persistence helper')
  assert.match(scheduleBlock, /return await scheduleNative\(/,
    'native notification scheduling must be awaited')
  assert.match(scheduleBlock, /may delay delivery/, 'agent must explain inexact alarm delivery')
  assert.match(scheduleBlock, /No reminder was saved/,
    'failed native scheduling must clearly report that no reminder was stored')
  assert.doesNotMatch(scheduleBlock, /scheduleReminder\(String\(args\.title/,
    'agent must not persist a reminder before native scheduling')

  // Native cancellation must succeed before the local reminder is deleted.
  const cancelBlock = agentSource.match(/if \(name === 'cancel_reminder'\) \{([\s\S]*?)\n  \}/)?.[1] || ''
  assert.match(cancelBlock, /await cancelNative\(/)
  assert.ok(cancelBlock.indexOf('await cancelNative(') < cancelBlock.indexOf('cancelReminder(target.id)'),
    'local reminder deletion must happen after native cancellation')
  assert.match(cancelBlock, /The reminder remains saved/,
    'failed native cancellation must leave the reminder record intact')

  console.log('NOVA reminder service tests passed.')
  process.exit(0)
} finally {
  await fs.rm(directory, { recursive: true, force: true })
}