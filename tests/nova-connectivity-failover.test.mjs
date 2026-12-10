import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

assert.match(app, /const automaticOfflineFallback = useRef\(false\)/);
assert.match(app, /backendStatus === 'offline'[\s\S]*?nativeInferenceStatus\?\.modelLoaded[\s\S]*?setChatMode\('local'\)/);
assert.match(app, /backendStatus === 'online' \|\| \(backendStatus === 'local' && navigator\.onLine\)/);
assert.match(app, /automaticOfflineFallback\.current = false[\s\S]*?setChatMode\('server'\)/);
assert.match(app, /automaticOfflineFallback\.current = false[\s\S]*?setChatMode\('local'\)/);
assert.match(app, /navigator\.onLine/);
console.log('NOVA automatic online/offline mode failover checks passed.');
