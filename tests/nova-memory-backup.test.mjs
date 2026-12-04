import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-memory-backup-'))
const sourceRoot = path.resolve('src/core')
const compile = async (source, output, replacements = []) => {
  let text = await fs.readFile(path.join(sourceRoot, source), 'utf8')
  for (const [from, to] of replacements) text = text.replaceAll(from, to)
  const result = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 }
  })
  await fs.writeFile(path.join(directory, output), result.outputText)
}

class MemoryStorage {
  values = new Map()
  getItem(key) { return this.values.get(key) ?? null }
  setItem(key, value) { this.values.set(key, String(value)) }
  removeItem(key) { this.values.delete(key) }
}
globalThis.localStorage = new MemoryStorage()

try {
  await compile('createId.ts', 'createId.js')
  await compile('memoryManager.ts', 'memoryManager.js', [["'./createId'","'./createId.js'"]])
  await compile('memoryBackup.ts', 'memoryBackup.js', [["'./memoryManager'","'./memoryManager.js'"]])
  const { createMemoryBackup, parseMemoryBackup } = await import(pathToFileURL(path.join(directory, 'memoryBackup.js')))
  const safe = [
    { id: 'a', content: 'I prefer concise replies.', createdAt: 1000 },
    { id: 'b', content: '  I   prefer concise replies.  ', createdAt: 2000 },
    { id: 'c', content: 'I enjoy hiking.', createdAt: 3000 },
    { id: 'd', content: 'My password is secret123', createdAt: 4000 },
  ]
  const backup = createMemoryBackup(safe, new Date('2026-12-04T00:00:00.000Z'))
  assert.equal(backup.format, 'nova-memory-backup')
  assert.equal(backup.version, 1)
  assert.deepEqual(backup.memories.map(item => item.id), ['a', 'c'])
  assert.deepEqual(parseMemoryBackup(JSON.stringify(backup)).map(item => item.content), [
    'I prefer concise replies.', 'I enjoy hiking.'
  ])
  assert.throws(() => parseMemoryBackup('{bad json'), /valid JSON/)
  assert.throws(() => parseMemoryBackup(JSON.stringify({ format: 'other', version: 1, memories: [] })), /Unsupported/)
  assert.throws(() => parseMemoryBackup(' '.repeat(100 * 1024 + 1)), /too large/)
  const malformed = { ...backup, memories: [...backup.memories, { id: 'bad', content: 'Call +1 (555) 123-4567', createdAt: 5000 }] }
  assert.equal(parseMemoryBackup(JSON.stringify(malformed)).length, 2)
  assert.throws(() => createMemoryBackup(Array.from({ length: 501 }, (_, i) => ({
    id: String(i), content: 'A distinct safe preference ' + i, createdAt: i + 1
  }))), /item limit/)
  console.log('NOVA memory backup tests passed.')
} finally {
  await fs.rm(directory, { recursive: true, force: true })
}
