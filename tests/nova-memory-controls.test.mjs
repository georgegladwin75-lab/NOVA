import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-memory-controls-'))
const sourceRoot = path.resolve('src/core')
class MemoryStorage {
  values = new Map()
  getItem(key) { return this.values.get(key) ?? null }
  setItem(key, value) { this.values.set(key, String(value)) }
  removeItem(key) { this.values.delete(key) }
}
globalThis.localStorage = new MemoryStorage()

try {
  for (const [source, output, replacement] of [
    ['createId.ts', 'createId.js', null],
    ['memoryManager.ts', 'memoryManager.js', ["'./createId'", "'./createId.js'"]],
  ]) {
    let sourceText = await fs.readFile(path.join(sourceRoot, source), 'utf8')
    if (replacement) sourceText = sourceText.replaceAll(replacement[0], replacement[1])
    const result = ts.transpileModule(sourceText, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 }
    })
    await fs.writeFile(path.join(directory, output), result.outputText)
  }

  const { saveMemory, getMemories, updateMemorySettings, rankMemoriesForContext } =
    await import(pathToFileURL(path.join(directory, 'memoryManager.js')))
  const normal = saveMemory('I prefer short technical explanations.')
  const important = saveMemory('I am learning Android development.')
  updateMemorySettings(important.id, { pinned: true, importance: 'important' })
  assert.equal(getMemories().find(item => item.id === important.id)?.pinned, true)
  assert.equal(rankMemoriesForContext(getMemories(), 'technical explanations', 2)[0].id, important.id)

  const expiring = saveMemory('I am planning a weekend hike.')
  updateMemorySettings(expiring.id, { expiresAt: Date.now() + 60_000 })
  const persisted = JSON.parse(localStorage.getItem('nova-memory'))
  const expiredRaw = persisted.find(item => item.id === expiring.id)
  expiredRaw.expiresAt = Date.now() - 1
  localStorage.setItem('nova-memory', JSON.stringify(persisted))
  assert.equal(getMemories().some(item => item.id === expiring.id), false)
  assert.equal(JSON.parse(localStorage.getItem('nova-memory')).some(item => item.id === expiring.id), false)

  const pinnedExpiring = saveMemory('Keep this pinned reminder.')
  updateMemorySettings(pinnedExpiring.id, { pinned: true, expiresAt: Date.now() + 60_000 })
  const pinnedRaw = JSON.parse(localStorage.getItem('nova-memory'))
  pinnedRaw.find(item => item.id === pinnedExpiring.id).expiresAt = Date.now() - 1
  localStorage.setItem('nova-memory', JSON.stringify(pinnedRaw))
  assert.equal(getMemories().some(item => item.id === pinnedExpiring.id), true)
  updateMemorySettings(pinnedExpiring.id, { pinned: false })
  assert.equal(getMemories().some(item => item.id === pinnedExpiring.id), false)

  assert.throws(() => updateMemorySettings(normal.id, { expiresAt: Date.now() - 1 }), /future date/)
  console.log('NOVA memory controls tests passed.')
} finally {
  await fs.rm(directory, { recursive: true, force: true })
}
