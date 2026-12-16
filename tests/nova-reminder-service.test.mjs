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

  const { scheduleReminder, loadReminders, cancelReminder, armReminder } = await import(pathToFileURL(path.join(directory, 'reminderService.js')))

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
  const delivered = await scheduleReminderWithDelivery('Medicine', Date.now() + 90_000, async (...args) => { deliveryArgs = args })
  assert.equal(deliveryArgs[1], delivered.when)
  assert.equal(deliveryArgs[2], 'NOVA reminder')
  assert.equal(deliveryArgs[3], 'Medicine')
  assert.equal(loadReminders().some(item => item.id === delivered.id), true)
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

  console.log('NOVA reminder service tests passed.')
  process.exit(0)
} finally {
  await fs.rm(directory, { recursive: true, force: true })
}