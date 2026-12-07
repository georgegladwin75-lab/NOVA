import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-memory-search-'))
const sourceRoot = path.resolve('src/core')

try {
  const text = await fs.readFile(path.join(sourceRoot, 'memorySearch.ts'), 'utf8')
  const result = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 }
  })
  await fs.writeFile(path.join(directory, 'memorySearch.js'), result.outputText)

  const { rankMemoriesRelated, tokenizeMemory, buildIdf, toVector, cosineSimilarity } = await import(pathToFileURL(path.join(directory, 'memorySearch.js')))

  const memories = [
    { id: 'a', content: 'I prefer concise answers and short explanations.', createdAt: 100 },
    { id: 'b', content: 'My favourite activity is hiking in the hills.', createdAt: 200 },
    { id: 'c', content: 'I prefer concise replies for technical explanations.', createdAt: 300 },
    { id: 'd', content: 'I enjoy cooking pasta on weekends.', createdAt: 400 },
  ]

  const ranked = rankMemoriesRelated(memories, 'concise technical explanation', 2)
  assert.equal(ranked[0].id, 'c')
  assert.ok(ranked.length <= 2)

  assert.deepEqual(rankMemoriesRelated(memories, '', 2).map(item => item.id), memories.slice(0, 2).map(item => item.id))
  assert.equal(rankMemoriesRelated(memories, 'hiking', 100).length, 1)
  assert.deepEqual(rankMemoriesRelated(memories, 'hiking', 0), [])
  assert.deepEqual(rankMemoriesRelated([], 'anything', 5), [])

  assert.deepEqual(tokenizeMemory('Hello, World! 42'), ['hello', 'world', '42'])
  const idf = buildIdf([['hello', 'world'], ['hello']])
  assert.ok(idf.get('hello') < idf.get('world'))
  const vector = toVector(['hello', 'hello', 'world'], idf)
  assert.ok((vector.get('hello') || 0) > 0)
  assert.equal(cosineSimilarity(new Map(), new Map()), 0)
  assert.ok(cosineSimilarity(vector, vector) > 0.99)

  console.log('NOVA related-memory search tests passed.')
} finally {
  await fs.rm(directory, { recursive: true, force: true })
}