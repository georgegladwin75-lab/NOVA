import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/core/apiBaseUrl.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports, String, URL });
const { resolveApiBaseUrl, validateApiBaseUrl, DEFAULT_NATIVE_API_BASE_URL } = module.exports;

assert.equal(DEFAULT_NATIVE_API_BASE_URL, '', 'native builds must not depend on a hosted provider');
assert.ok(!source.toLowerCase().includes('onrender.com'), 'the Android API default must not reference Render');
assert.equal(resolveApiBaseUrl(true), '', 'Android has no third-party server default');
assert.equal(resolveApiBaseUrl(false), '', 'web keeps same-origin routing when no base URL is configured');
assert.equal(resolveApiBaseUrl(true, 'http://127.0.0.1:3001'), 'http://127.0.0.1:3001', 'Android can use an explicitly configured phone-local server');
assert.equal(resolveApiBaseUrl(true, 'https://example.test/api/'), 'https://example.test/api', 'Android can use an explicitly configured self-hosted endpoint');
assert.equal(resolveApiBaseUrl(false, 'https://example.test/'), 'https://example.test', 'web can use an explicit API endpoint');
console.log('All API endpoint configuration tests passed.');

assert.equal(validateApiBaseUrl('http://127.0.0.1:3001'), 'http://127.0.0.1:3001', 'loopback HTTP remains available for the local phone server');
assert.equal(validateApiBaseUrl('https://192.168.1.20:3001'), 'https://192.168.1.20:3001', 'LAN servers require HTTPS');
assert.throws(() => validateApiBaseUrl('http://192.168.1.20:3001'), /Use HTTPS/, 'LAN HTTP is rejected by the app');
assert.throws(() => validateApiBaseUrl('http://example.test'), /Use HTTPS/, 'public HTTP is rejected by the app');
