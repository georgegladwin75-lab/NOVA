import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const sourceRoot = path.resolve('src/services')
const directory = await fs.mkdtemp(path.join(sourceRoot, '.nova-reminder-service-'))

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
  await fs.writeFile(path.join(directory, 'reminderService.js'), result.outputText.replace(
    "from './schedulerService'",
    "from './schedulerService.js'"
  ))
  const schedulerText = await fs.readFile(path.join(sourceRoot, 'schedulerService.ts'), 'utf8')
  const schedulerResult = ts.transpileModule(schedulerText, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 }
  })
  await fs.writeFile(path.join(directory, 'schedulerService.js'), schedulerResult.outputText)

  const { scheduleReminder, loadReminders, cancelReminder, armReminder } = await import(pathToFileURL(path.join(directory, 'reminderService.js')))

  const reminder = scheduleReminder('Tea', Date.now() + 60_000)
  assert.equal(reminder.title, 'Tea')
  assert.equal(loadReminders().length, 1)
  assert.equal(loadReminders()[0].id, reminder.id)

  cancelReminder(reminder.id)
  assert.equal(loadReminders().length, 0)

  // App UI records use numeric IDs and the text field; the startup scheduler must still restore them.
  localStorage.setItem('nova-reminders', JSON.stringify([{ id: 1730000000000, text: 'App-created reminder', when: Date.now() + 60_000 }]));
  assert.equal(loadReminders()[0].id, '1730000000000');
  assert.equal(loadReminders()[0].title, 'App-created reminder');

  localStorage.removeItem('nova-reminders')
  const past = scheduleReminder('Past', Date.now() - 1000)
  // Past reminder should be marked fired.
  assert.equal(loadReminders()[0].fired, true)

  console.log('NOVA reminder service tests passed.')
  process.exit(0)
} finally {
  await fs.rm(directory, { recursive: true, force: true })
}