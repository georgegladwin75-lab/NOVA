import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/core/apiBaseUrl.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports, String });
const { resolveApiBaseUrl, DEFAULT_NATIVE_API_BASE_URL } = module.exports;

assert.equal(resolveApiBaseUrl(true), DEFAULT_NATIVE_API_BASE_URL, 'Android defaults to the hosted NOVA backend');
assert.equal(resolveApiBaseUrl(true), 'https://nova-backend-9621.onrender.com');
assert.equal(resolveApiBaseUrl(false), '', 'web keeps same-origin routing when no base URL is configured');
assert.equal(resolveApiBaseUrl(true, 'https://example.test/api/'), 'https://example.test/api', 'explicit endpoint overrides the default');
assert.equal(resolveApiBaseUrl(false, 'https://example.test/'), 'https://example.test', 'web can use an explicit API endpoint');
console.log('All API endpoint configuration tests passed.');
