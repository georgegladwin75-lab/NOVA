import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const manifest = await readFile(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
const network = await readFile(new URL('../android/app/src/main/res/xml/network_security_config.xml', import.meta.url), 'utf8');
const gradle = await readFile(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
const releaseWorkflow = await readFile(new URL('../.github/workflows/android-release.yml', import.meta.url), 'utf8');

assert.match(manifest, /android:allowBackup="false"/);
assert.match(manifest, /android:usesCleartextTraffic="false"/);
assert.match(manifest, /android:networkSecurityConfig="@xml\/network_security_config"/);
assert.match(manifest, /android:exported="false"/);
assert.match(network, /<base-config cleartextTrafficPermitted="false"\s*\/>/);
assert.match(network, /<domain includeSubdomains="false">127\.0\.0\.1<\/domain>/);
assert.match(gradle, /requiredSigningEnv\s*=\s*\['NOVA_KEYSTORE_PATH', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD'\]/);
assert.match(gradle, /signingConfig signingConfigs\.novaPermanent/);
for (const secret of ['NOVA_KEYSTORE_BASE64', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD']) {
  assert.ok(releaseWorkflow.includes(secret), 'release workflow must consume ' + secret);
}
assert.match(releaseWorkflow, /backend_url:[\s\S]*?required: true/);
assert.match(releaseWorkflow, /npm audit --audit-level=low/);
console.log('NOVA Android privacy and production release-gate tests passed.');
