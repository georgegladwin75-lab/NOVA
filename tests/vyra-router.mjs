import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/core/vyraRouter.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports });
const { resolveVYRAPlan, shouldFallbackToOffline } = module.exports;

assert.equal(resolveVYRAPlan({ mode: 'auto', backendStatus: 'online', hasAttachments: false }).engine, 'online');
assert.equal(resolveVYRAPlan({ mode: 'auto', backendStatus: 'offline', hasAttachments: false }).engine, 'offline');
assert.equal(resolveVYRAPlan({ mode: 'auto', backendStatus: 'offline', hasAttachments: true }).engine, 'online');
assert.equal(resolveVYRAPlan({ mode: 'offline', backendStatus: 'online', hasAttachments: true }).engine, 'blocked');
assert.equal(resolveVYRAPlan({ mode: 'online', backendStatus: 'offline', hasAttachments: false }).engine, 'online');
assert.equal(shouldFallbackToOffline({ mode: 'auto', hasAttachments: false, errorCode: 'provider_unavailable' }), true);
assert.equal(shouldFallbackToOffline({ mode: 'auto', hasAttachments: true, errorCode: 'provider_unavailable' }), false);
assert.equal(shouldFallbackToOffline({ mode: 'online', hasAttachments: false, errorCode: 'provider_unavailable' }), false);
assert.equal(shouldFallbackToOffline({ mode: 'auto', hasAttachments: false, errorMessage: 'Invalid token' }), false);
console.log('All VYRA routing tests passed.');
