import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-memory-ranking-'))
const sourceRoot = path.resolve('src/core')
class MemoryStorage {
  getItem() { return null }
  setItem() {}
  removeItem() {}
}
globalThis.localStorage = new MemoryStorage()

try {
  for (const [source, output, replacements] of [
    ['createId.ts', 'createId.js', []],
    ['memoryManager.ts', 'memoryManager.js', [["'./createId'","'./createId.js'"]]],
  ]) {
    const text = await fs.readFile(path.join(sourceRoot, source), 'utf8')
    const transformed = text.replaceAll(...(replacements[0] || ['', '']))
    const result = ts.transpileModule(transformed, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 }
    })
    await fs.writeFile(path.join(directory, output), result.outputText)
  }

  const { rankMemoriesForContext } = await import(pathToFileURL(path.join(directory, 'memoryManager.js')))
  const memories = [
    { id: 'a', content: 'I prefer concise answers and short explanations.', createdAt: 100 },
    { id: 'b', content: 'My favourite activity is hiking in the hills.', createdAt: 200 },
    { id: 'c', content: 'I prefer concise replies for technical explanations.', createdAt: 300 },
    { id: 'd', content: 'I enjoy cooking pasta on weekends.', createdAt: 400 },
  ]
  const ranked = rankMemoriesForContext(memories, 'concise technical explanation', 2)
  assert.deepEqual(ranked.map(item => item.id), ['c', 'a'])
  assert.deepEqual(rankMemoriesForContext(memories, 'astronomy telescope', 8), [])
  assert.deepEqual(rankMemoriesForContext(memories, '', 2).map(item => item.id), ['d', 'c'])
  assert.equal(rankMemoriesForContext(memories, 'hiking', 100).length, 1)
  assert.deepEqual(rankMemoriesForContext(memories, 'hiking', 0), [])
  console.log('NOVA memory retrieval ranking tests passed.')
} finally {
  await fs.rm(directory, { recursive: true, force: true })
}
