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

assert.match(manifest, /android:allowBackup="false"/);
assert.match(manifest, /android:usesCleartextTraffic="false"/);
assert.match(manifest, /android:networkSecurityConfig="@xml\\/network_security_config"/);
assert.match(manifest, /android:exported="false"/);
assert.match(network, /<base-config cleartextTrafficPermitted="false"\\s*\\/>/);
assert.match(network, /<domain includeSubdomains="false">127\\.0\\.0\\.1<\\/domain>/);
assert.match(gradle, /requiredSigningEnv\\s*=\\s*\\['NOVA_KEYSTORE_PATH', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD'\\]/);
assert.match(gradle, /signingConfig signingConfigs\\.novaPermanent/);
assert.match(gradle, /task\\.name == 'preReleaseBuild'/);
assert.match(gradle, /Release signing is required/);
assert.doesNotMatch(app, /nova-server-url|Self-hosted · Local model|Phone model library|nova-chat-mode/);
assert.match(api, /Phone-only runtime: never fall through to a separate NOVA server/);
assert.match(api, /status: 501/);
assert.doesNotMatch(api, /fetch\\(\\`\\$\\{baseUrl\\}/);
for (const secret of ['NOVA_KEYSTORE_BASE64', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD']) {
  assert.ok(releaseScript.includes(secret), 'release script must consume ' + secret);
}
assert.match(releaseScript, /--backend-url[\\s\\S]*?required/);
assert.match(releaseScript, /\\/api\\/status/);
assert.match(releaseScript, /body\\?\\.online !== true/);
assert.match(releaseScript, /npm audit --audit-level=low/);
console.log('NOVA Android privacy and phone-only runtime tests passed.');
