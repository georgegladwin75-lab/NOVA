import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const manifest = await readFile(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
const network = await readFile(new URL('../android/app/src/main/res/xml/network_security_config.xml', import.meta.url), 'utf8');
const gradle = await readFile(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
const modelPlugin = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaModelStorePlugin.java', import.meta.url), 'utf8');
const modelTypes = await readFile(new URL('../src/services/onDeviceModels.ts', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
const releaseWorkflow = await readFile(new URL('../.github/workflows/android-release.yml', import.meta.url), 'utf8');

assert.match(manifest, /android:allowBackup="false"/);
assert.match(manifest, /android:usesCleartextTraffic="false"/);
assert.match(manifest, /android:networkSecurityConfig="@xml\/network_security_config"/);
assert.match(manifest, /android:exported="false"/);
assert.match(network, /<base-config cleartextTrafficPermitted="false"\s*\/>/);
assert.match(network, /<domain includeSubdomains="false">127\.0\.0\.1<\/domain>/);
assert.match(gradle, /requiredSigningEnv\s*=\s*\['NOVA_KEYSTORE_PATH', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD'\]/);
assert.match(gradle, /signingConfig signingConfigs\.novaPermanent/);
assert.match(gradle, /task\.name == 'preReleaseBuild'/);
assert.match(gradle, /if \(hasReleaseSigning\)/);
assert.match(gradle, /Release signing is required/);
assert.match(modelPlugin, /RECOMMENDED_MODEL_REVISION[\s\S]*?dd26da440ef0330c47919d1ecae0966d24022222/);
assert.match(modelPlugin, /RECOMMENDED_MODEL_SHA256[\s\S]*?6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e/);
assert.match(modelPlugin, /RECOMMENDED_MODEL_SHA256\.equalsIgnoreCase\(actualSha256\)/);
assert.match(modelPlugin, /publisherSignatureVerified\", false/);
assert.match(modelPlugin, /file\\.getName\\(\\) \\+ \\\"\\.sha256\\\"/);
assert.match(modelPlugin, /file\\.getName\\(\\) \\+ \\\"\\.source\\\"/);
assert.match(modelPlugin, /id \\+ \\\"\\.sourceChecksumVerified\\\"/);
assert.match(app, /Source checksum: verified against pinned Hugging Face metadata/);
assert.doesNotMatch(app, /publisher checksum was not verified/);
assert.match(modelTypes, /revision\?: string/);
assert.match(modelTypes, /sourceChecksumVerified\?: boolean/);
assert.match(modelTypes, /publisherSignatureVerified\?: boolean/);
for (const secret of ['NOVA_KEYSTORE_BASE64', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD']) {
  assert.ok(releaseWorkflow.includes(secret), 'release workflow must consume ' + secret);
}
assert.match(releaseWorkflow, /backend_url:[\s\S]*?required: true/);
assert.match(releaseWorkflow, /\/api\/status/);
assert.match(releaseWorkflow, /body\?\.online !== true/);
assert.match(releaseWorkflow, /npm audit --audit-level=low/);
console.log('NOVA Android privacy and production release-gate tests passed.');
