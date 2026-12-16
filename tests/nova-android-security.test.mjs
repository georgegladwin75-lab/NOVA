import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const [manifest, network, gradle, app, api, releaseScript] = await Promise.all([
  read('../android/app/src/main/AndroidManifest.xml'),
  read('../android/app/src/main/res/xml/network_security_config.xml'),
  read('../android/app/build.gradle'),
  read('../src/App.tsx'),
  read('../src/services/api.ts'),
  read('../tools/release-android.sh'),
]);

assert.ok(manifest.includes('android:allowBackup="false"'));
assert.ok(manifest.includes('android:usesCleartextTraffic="false"'));
assert.ok(manifest.includes('@xml/network_security_config'));
assert.ok(manifest.includes('android:exported="false"'));
assert.ok(network.includes('cleartextTrafficPermitted="false"'));
assert.ok(network.includes('127.0.0.1'));
assert.ok(gradle.includes("['NOVA_KEYSTORE_PATH', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD']"));
assert.ok(gradle.includes('signingConfig signingConfigs.novaPermanent'));
assert.ok(gradle.includes("task.name == 'preReleaseBuild'"));
assert.ok(gradle.includes('Release signing is required'));
for (const retired of ['nova-server-url', 'Self-hosted · Local model', 'Phone model library', 'nova-chat-mode']) {
  assert.ok(!app.includes(retired), 'App.tsx no longer contains ' + retired)
}
assert.ok(api.includes('Phone-only API facade'));
assert.ok(api.includes('handleLocalRequest'));
assert.ok(!api.includes('VITE_API_BASE_URL'));
assert.ok(!api.includes('nova-api-base-url'));
assert.ok(api.includes('status: 501'));
assert.ok(!api.includes('const baseUrl = getApiBaseUrl()'));
for (const secret of ['NOVA_KEYSTORE_BASE64', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD']) {
  assert.ok(releaseScript.includes(secret), 'release script must consume ' + secret);
}
assert.ok(releaseScript.includes('--backend-url') && releaseScript.includes('required'));
assert.ok(releaseScript.includes('/api/status'));
assert.ok(releaseScript.includes('body?.online !== true'));
assert.ok(releaseScript.includes('npm audit --audit-level=low'));
console.log('NOVA Android privacy and phone-only runtime tests passed.');
