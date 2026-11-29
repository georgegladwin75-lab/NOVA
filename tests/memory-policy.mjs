import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/core/memoryManager.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;

const values = new Map();
const localStorage = {
  getItem: key => values.has(key) ? values.get(key) : null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: key => values.delete(key)
};
const module = { exports: {} };
vm.runInNewContext(compiled, {
  module, exports: module.exports, localStorage,
  require: name => name === './createId' ? { createId: () => 'memory-test-id' } : (() => { throw new Error('Unexpected import: ' + name) })(),
  Date, JSON, Array, String, RegExp
});
const memory = module.exports;

assert.equal(memory.isMemoryEnabled(), false, 'automatic memory must be off by default');
memory.setMemoryEnabled(true);
assert.equal(memory.isMemoryEnabled(), true, 'user can enable automatic memory');
memory.setMemoryEnabled(false);
assert.equal(memory.isMemoryEnabled(), false, 'user can disable automatic memory');

assert.equal(memory.isSafeMemoryContent('I prefer short, clear explanations.'), true);
for (const unsafe of [
  'My password is abc123',
  'My medical diagnosis is private',
  'My bank account number is 123456',
  'My home address is 10 Example Street',
  'My API key is secret-value',
  'My religion is private',
  'My political affiliation is private',
  'My sexual orientation is private',
  'My race and ethnicity are private',
  'My trade union membership is private',
  'My criminal history is private',
  'My disability status is private',
  'My immigration status is private',
  'My gender identity is private'
]) assert.equal(memory.isSafeMemoryContent(unsafe), false, 'sensitive memory rejected: ' + unsafe);

assert.throws(() => memory.saveMemory('My medical diagnosis is private'), /Invalid memory content/);
const saved = memory.saveMemory('I prefer short, clear explanations.');
assert.equal(memory.getMemories().length, 1);
assert.equal(memory.saveMemory('I prefer short, clear explanations.').id, saved.id, 'duplicate memories are not added');
memory.deleteMemory(saved.id);
assert.equal(memory.getMemories().length, 0);
memory.saveMemory('I prefer short, clear explanations.');
memory.clearMemories();
assert.equal(memory.getMemories().length, 0);


import { containsSensitiveMemoryContent, sanitizeMemoryActions } from '../server/memory-policy.js';

assert.equal(containsSensitiveMemoryContent('My API key is private'), true);
for (const unsafe of ['My religion is private', 'My political affiliation is private', 'My sexual orientation is private', 'My race and ethnicity are private', 'My trade union membership is private', 'My criminal history is private', 'My disability status is private', 'My immigration status is private', 'My gender identity is private']) {
  assert.equal(containsSensitiveMemoryContent(unsafe), true, 'server blocks sensitive memory: ' + unsafe);
}
assert.equal(containsSensitiveMemoryContent('I prefer concise explanations'), false);
const filtered = sanitizeMemoryActions({ actions: [
  { type: 'add', content: 'I prefer concise answers.' },
  { type: 'add', content: 'I prefer concise answers.' },
  { type: 'add', content: 'My password is secret' },
  { type: 'update', id: 'known-id', content: 'I now prefer detailed answers.' },
  { type: 'update', id: 'unknown-id', content: 'Invented memory.' },
  { type: 'delete', id: 'known-id' }
] }, [{ id: 'known-id', content: 'I prefer short answers.' }]);
assert.deepEqual(JSON.parse(JSON.stringify(filtered)), [
  { type: 'add', content: 'I prefer concise answers.' },
  { type: 'update', id: 'known-id', content: 'I now prefer detailed answers.' }
]);
assert.deepEqual(sanitizeMemoryActions({ actions: [{ type: 'add', content: 'x'.repeat(201) }] }, []), []);

console.log('All memory privacy tests passed.');
