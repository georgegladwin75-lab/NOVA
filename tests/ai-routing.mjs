import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/core/aiRouting.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports });
const { resolveAIMode } = module.exports;

assert.equal(resolveAIMode('auto', 'online'), 'online');
assert.equal(resolveAIMode('auto', 'offline'), 'offline');
assert.equal(resolveAIMode('auto', 'checking'), 'online');
assert.equal(resolveAIMode('online', 'offline'), 'online');
assert.equal(resolveAIMode('offline', 'online'), 'offline');

console.log('All online/offline routing tests passed.');
