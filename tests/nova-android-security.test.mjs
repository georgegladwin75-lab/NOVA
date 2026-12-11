import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const manifest = await readFile(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
const network = await readFile(new URL('../android/app/src/main/res/xml/network_security_config.xml', import.meta.url), 'utf8');
const gradle = await readFile(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
const modelPlugin = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaModelStorePlugin.java', import.meta.url), 'utf8');
const modelTypes = await readFile(new URL('../src/services/onDeviceModels.ts', import.meta.url), 'utf8');
const scheduler = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaSchedulerPlugin.java', import.meta.url), 'utf8');
const schedulerService = await readFile(new URL('../src/services/schedulerService.ts', import.meta.url), 'utf8');
const bootReceiver = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaBootReceiver.java', import.meta.url), 'utf8');
const wakeWordService = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaWakeWordService.java', import.meta.url), 'utf8');
const wakeWordPlugin = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaWakeWordPlugin.java', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
const secureStorage = await readFile(new URL('../src/services/secureStorage.ts', import.meta.url), 'utf8');
const deviceKeys = await readFile(new URL('../src/core/deviceKeys.ts', import.meta.url), 'utf8');
const apiService = await readFile(new URL('../src/services/api.ts', import.meta.url), 'utf8');
const securityPanel = await readFile(new URL('../src/components/SecurityPanel.tsx', import.meta.url), 'utf8');
const secureStoragePlugin = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/NovaSecureStoragePlugin.java', import.meta.url), 'utf8');
const releaseScript = await readFile(new URL('../tools/release-android.sh', import.meta.url), 'utf8');

assert.ok(manifest.includes('android.permission.POST_NOTIFICATIONS'));
assert.ok(manifest.includes('android.intent.action.BOOT_COMPLETED'));
assert.ok(scheduler.includes('canScheduleExactAlarms()'));
assert.ok(scheduler.includes('call.reject(error.getMessage()'));
assert.ok(schedulerService.includes('id > 0x7fffffff'));
assert.ok(schedulerService.includes('triggerAt <= Date.now()'));
assert.ok(scheduler.includes('setAndAllowWhileIdle'));
assert.ok(scheduler.includes('requestPermissionForAlias("notifications"'));
assert.ok(bootReceiver.includes('scheduleStored(context, id, time, title, body)'));
assert.ok(wakeWordService.includes('FOREGROUND_SERVICE_TYPE_MICROPHONE'));
assert.ok(wakeWordService.includes('ACTION_ERROR'));
assert.ok(wakeWordPlugin.includes('RECEIVER_NOT_EXPORTED'));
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
assert.ok(modelPlugin.includes('file.getName() + ".sha256"'));
assert.ok(modelPlugin.includes('id + ".sourceChecksumVerified"'));
assert.ok(modelPlugin.includes('file.getName() + ".source"'));
assert.match(app, /Source checksum: verified against pinned Hugging Face metadata/);
assert.doesNotMatch(app, /publisher checksum was not verified/);
assert.match(modelTypes, /revision\?: string/);
assert.match(modelTypes, /sourceChecksumVerified\?: boolean/);
assert.match(modelTypes, /publisherSignatureVerified\?: boolean/);
for (const secret of ['NOVA_KEYSTORE_BASE64', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD']) {
  assert.ok(releaseScript.includes(secret), 'release script must consume ' + secret);
}
assert.match(releaseScript, /--backend-url[\s\S]*?required/);
assert.match(releaseScript, /\/api\/status/);
assert.match(releaseScript, /body\?\.online !== true/);
assert.match(releaseScript, /npm audit --audit-level=low/);

const mainActivity = await readFile(new URL('../android/app/src/main/java/com/nova/assistant/MainActivity.java', import.meta.url), 'utf8');
const variables = await readFile(new URL('../android/variables.gradle', import.meta.url), 'utf8');

// Native features must be registered and their foreground-service permissions
// must agree with the service declarations in the merged app manifest.
// Secret writes must be awaited so the UI never reports success before AndroidKeyStore confirms persistence.
assert.match(secureStorage, /export async function writeSecureValue[\s\S]*?await NativeSecureStorage\.set/);
assert.match(secureStorage, /await NativeSecureStorage\.remove/);
assert.match(secureStorage, /Nothing was reported as saved/);
assert.match(deviceKeys, /export async function setDeviceKey[\s\S]*?await writeSecureValue/);
assert.match(apiService, /export async function setApiToken[\s\S]*?await writeSecureValue/);
assert.match(app, /await Promise\.all\([\s\S]*?setDeviceKey\('groq'/);
assert.match(app, /await setApiToken\(tokenInput\.trim\(\)\)/);
assert.match(app, /tokenSaveError && <p role="alert">/);
assert.match(secureStoragePlugin, /KeyStore\.getInstance\("AndroidKeyStore"\)/);
assert.match(secureStoragePlugin, /Cipher\.getInstance\("AES\/GCM\/NoPadding"\)/);
assert.match(secureStoragePlugin, /\.commit\(\)/);
assert.match(securityPanel, /await setApiToken\(data\.token\)/);
assert.match(securityPanel, /await setApiToken\(''\)/);

assert.ok(mainActivity.includes('registerPlugin(NovaWakeWordPlugin.class)'));
assert.ok(mainActivity.includes('registerPlugin(NovaSchedulerPlugin.class)'));
assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE_MICROPHONE/);
assert.match(manifest, /android:name="\.NovaWakeWordService"[\s\S]*?android:foregroundServiceType="microphone"/);
assert.match(manifest, /android:name="\.NovaPhoneServerService"[\s\S]*?android:foregroundServiceType="specialUse"/);
assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE_SPECIAL_USE/);
assert.match(variables, /targetSdkVersion\s*=\s*36/);
assert.ok(wakeWordPlugin.includes('startForegroundService(i)'));
assert.ok(wakeWordService.includes('stopForeground(true)'));

console.log('NOVA Android privacy and production release-gate tests passed.');
