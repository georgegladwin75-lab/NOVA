import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const [manifest, network, gradle, app, api, releaseScript, mainActivity, secureStorage, deviceKeys, localApi, indexHtml] = await Promise.all([
  read('../android/app/src/main/AndroidManifest.xml'),
  read('../android/app/src/main/res/xml/network_security_config.xml'),
  read('../android/app/build.gradle'),
  read('../src/App.tsx'),
  read('../src/services/api.ts'),
  read('../tools/release-android.sh'),
  read('../android/app/src/main/java/com/nova/assistant/MainActivity.java'),
  read('../android/app/src/main/java/com/nova/assistant/NovaSecureStoragePlugin.java'),
  read('../src/core/deviceKeys.ts'),
  read('../src/core/localApi.ts'),
  read('../index.html'),
]);

assert.ok(manifest.includes('android:allowBackup="false"'));
assert.ok(manifest.includes('android:usesCleartextTraffic="false"'));
assert.ok(manifest.includes('@xml/network_security_config'));
assert.ok(manifest.includes('android:exported="false"'));
assert.ok(!manifest.includes('android.permission.SEND_SMS'), 'NOVA must not request direct SMS-sending permission');
assert.ok(secureStorage.includes('AndroidKeyStore'));
assert.match(indexHtml, /http-equiv="Content-Security-Policy"/);
assert.match(indexHtml, /script-src 'self'/, 'app shell must not permit inline or remote scripts');
assert.match(indexHtml, /object-src 'none'/, 'app shell must disable embedded object content');
assert.match(indexHtml, /base-uri 'self'/, 'app shell must prevent hostile base URL overrides');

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
assert.ok(!api.includes('const baseUrl = getApiBaseUrl()'));
for (const secret of ['NOVA_KEYSTORE_BASE64', 'NOVA_KEYSTORE_PASSWORD', 'NOVA_KEY_ALIAS', 'NOVA_KEY_PASSWORD']) {
  assert.ok(releaseScript.includes(secret), 'release script must consume ' + secret);
}
assert.ok(releaseScript.includes('phone-only'), 'release script must describe the phone-only runtime');
assert.ok(!releaseScript.includes('--backend-url'), 'phone-only release must not require a public backend URL');
assert.ok(!releaseScript.includes('/api/status'), 'phone-only release must not probe a remote backend');
assert.ok(releaseScript.includes('npm run test:nova'));
assert.ok(releaseScript.includes('npm run test:security'));
assert.ok(releaseScript.includes('unset VITE_API_BASE_URL'), 'phone-only release must not inject a remote API base URL');
assert.ok(releaseScript.includes('assembleRelease'));
assert.ok(releaseScript.includes('apksigner') && releaseScript.includes('zipalign'));
assert.ok(mainActivity.includes('registerPlugin(NovaSecureStoragePlugin.class)'));
assert.ok(secureStorage.includes('AndroidKeyStore'));
assert.ok(secureStorage.includes('AES/GCM/NoPadding'));
assert.ok(secureStorage.includes('setRandomizedEncryptionRequired(true)'));
assert.ok(secureStorage.includes('SharedPreferences'));
assert.ok(secureStorage.includes('private SecretKey getExistingKey()'));
assert.ok(secureStorage.includes('Credential encryption key is missing'));
assert.ok(secureStorage.includes('cipher.init(Cipher.DECRYPT_MODE, key,'), 'decryption must never create a replacement key');
assert.ok(secureStorage.includes('if (!prefs.getAll().isEmpty())'), 'never generate a replacement key while encrypted credential records remain');
assert.ok(deviceKeys.includes('registerPlugin<SecureStoragePlugin>(\'NovaSecureStorage\')'));
assert.ok(deviceKeys.includes('SecureStorage.setAll'));
assert.ok(deviceKeys.includes('localStorage.removeItem'));
assert.ok(!deviceKeys.includes('localStorage.setItem'));
assert.ok(!deviceKeys.includes('localStorage.getItem(STORAGE_KEYS'));
assert.ok(localApi.includes('keys = await getDeviceKeys()'));
assert.ok(!localApi.includes('getDeviceKey('));
const devicePlugin = await read('../android/app/src/main/java/com/nova/assistant/NovaDevicePlugin.java');
assert.ok(devicePlugin.includes('private void confirmAndLaunch(PluginCall call, String summary, Intent intent)'));
assert.ok(devicePlugin.includes('launch(call, intent);'), 'routine app handoffs launch without a duplicate NOVA dialog');
assert.ok(devicePlugin.includes('APPS.put("instagram", "com.instagram.android")'), 'Instagram remains a supported alias');
assert.ok(devicePlugin.includes('resolveInstalledLaunchableApp(key)'), 'unknown app names must be resolved against installed launcher apps');
assert.ok(devicePlugin.includes('queryIntentActivities(launcherQuery, 0)'), 'discovery must be limited to launcher activities');
assert.ok(devicePlugin.includes('info.loadLabel(pm)'), 'app matching must use installed app labels');
assert.ok(devicePlugin.includes('getLaunchIntentForPackage(packageName)'), 'only a resolved launchable app may be opened');
assert.ok(!devicePlugin.includes('QUERY_ALL_PACKAGES'), 'do not request broad installed-package visibility');
assert.ok(manifest.includes('<action android:name="android.intent.action.MAIN" />') && manifest.includes('<category android:name="android.intent.category.LAUNCHER" />'), 'declare launcher-intent visibility for Android app discovery');
assert.ok(!devicePlugin.includes('AlarmClock.EXTRA_SKIP_UI, true'), 'alarm creation must retain Android Clock review UI');
assert.ok(!devicePlugin.includes('EXTRA_SKIP_UI, true'), 'timer creation must retain Android Clock review UI');
assert.ok(devicePlugin.includes('Never skip the Clock UI'), 'alarm and timer side effects must be reviewed in Android Clock');
assert.ok(!devicePlugin.includes('new AlertDialog.Builder(getActivity())'), 'routine app opening must not show a duplicate native dialog');
assert.ok(devicePlugin.includes('confirmAndLaunch(call, String.format'));
assert.ok(devicePlugin.includes('confirmAndLaunch(call, "Start a timer'));
assert.ok(devicePlugin.includes('confirmAndLaunch(call, "Open calendar'));
assert.ok(devicePlugin.includes('confirmAndLaunch(call, "Open " + key'));
assert.ok(devicePlugin.includes('You must press Call yourself'));
const shellPlugin = await read('../android/app/src/main/java/com/nova/assistant/NovaShellPlugin.java');
assert.ok(shellPlugin.includes('OPEN_SCHEMES = { "http", "https", "mailto" }'));
assert.ok(!shellPlugin.includes('"sms", "tel", "whatsapp"'), 'SMS and dialer handoffs must use their native confirmation plugins');
assert.ok(!shellPlugin.includes('Open file outside NOVA?'), 'opening a file requested by the user must not require a second confirmation');
assert.ok(shellPlugin.includes('writeAndOpenFile(call, safeName, mime, bytes);'), 'open the selected file directly in the Android MIME chooser');
assert.ok(shellPlugin.includes('safeOpenMime(requestedMime)'), 'external file MIME types must be restricted');
assert.ok(shellPlugin.includes('Do not hand HTML, SVG, scripts, or arbitrary active content to a viewer.'));
assert.ok(shellPlugin.includes('java.util.UUID.randomUUID()'), 'external file cache names must not overwrite prior files');
assert.ok(shellPlugin.includes('maxEncodedLength'), 'reject oversized base64 before decoding it into memory');
assert.ok(shellPlugin.includes('name.length() > 120'), 'bound external file display names');
assert.ok(shellPlugin.includes('requestedMime.length() <= 128'), 'bound untrusted MIME input');
const fileOpenHelper = shellPlugin.slice(shellPlugin.indexOf('private void writeAndOpenFile'));
assert.ok(fileOpenHelper.includes('"Open " + safeName'), 'chooser must use the sanitized display name');
assert.ok(!fileOpenHelper.includes('displayName'), 'native file helper must not reference an out-of-scope variable');
assert.ok(shellPlugin.includes('private String safeExtension(String mime)'), 'exported file extension must be derived from allowlisted MIME');
assert.ok(shellPlugin.includes('default: return ".bin";'), 'unknown and active content must use a neutral extension');
assert.ok(shellPlugin.includes('safeExtension(mime)'), 'untrusted filename extension must not control exported file type');
const wakePlugin = await read('../android/app/src/main/java/com/nova/assistant/NovaWakeWordPlugin.java');
const wakeService = await read('../android/app/src/main/java/com/nova/assistant/NovaWakeWordService.java');
assert.ok(wakePlugin.includes('ContextCompat.RECEIVER_NOT_EXPORTED'), 'wake-word event receiver must not be exported');
assert.ok(!wakeService.includes('startActivity(open)'), 'background wake-word service must not launch activities directly');
assert.ok(wakeService.includes('Hey NOVA detected — tap to open.'), 'wake-word detection should notify the user instead of launching the app');


assert.ok(shellPlugin.includes('FLAG_GRANT_READ_URI_PERMISSION'));
assert.ok(!shellPlugin.includes('FLAG_GRANT_WRITE_URI_PERMISSION'));


const smsPlugin = await read('../android/app/src/main/java/com/nova/assistant/NovaSmsPlugin.java');
assert.ok(smsPlugin.includes('new AlertDialog.Builder(getActivity())'));
assert.ok(smsPlugin.includes('Open the messaging app? NOVA will not send it.'));
assert.ok(smsPlugin.includes('confirmAndLaunch(call, "To:'));
assert.ok(smsPlugin.includes('confirmAndLaunch(call, "WhatsApp recipient:'));

const fileProviderPaths = await read('../android/app/src/main/res/xml/file_paths.xml');
assert.ok(smsPlugin.includes('Intent.ACTION_SENDTO'));
assert.ok(smsPlugin.includes('sms_body'));
assert.ok(!smsPlugin.includes('SmsManager'));
assert.ok(!smsPlugin.includes('requestPermissionForAlias'));
assert.ok(fileProviderPaths.includes('<cache-path name="nova_cache" path="nova-open/"'));
assert.ok(!fileProviderPaths.includes('<external-path'), 'FileProvider must not expose broad external storage');

assert.ok(app.includes("image/webp"), 'image attachments should use WebP when supported and smaller');
assert.ok(app.includes("canvas.toBlob(resolve, 'image/webp', 0.82)"), 'WebP conversion must use bounded quality');
assert.ok(app.includes('1920 / Math.max(bitmap.width, bitmap.height)'), 'image conversion must cap the longest edge');
assert.ok(app.includes('webp.size < file.size'), 'keep original image bytes when WebP is not smaller');
assert.ok(app.includes('return { dataUrl: await readOriginal()'), 'image conversion failure must preserve the original attachment');

console.log('NOVA Android privacy and phone-only runtime tests passed.');

const biometricPlugin = await read('../android/app/src/main/java/com/nova/assistant/NovaBiometricPlugin.java');
const biometricSetBlock = biometricPlugin.match(/public void setEnabled\(PluginCall call\) \{([\s\S]*?)\n    \}/)?.[1] || '';
assert.match(biometricSetBlock, /showAuthentication\(/, 'native biometric setting changes must require authentication');
assert.match(biometricSetBlock, /Authenticate to /);
assert.match(biometricPlugin, /onAuthenticationSucceeded[\s\S]*?onSuccess\.run\(\)/);

const appSource = await read('../src/App.tsx');
const biometricService = await read('../src/services/biometricService.ts');
assert.match(biometricService, /Security gate: biometric authentication requested/, 'Sentinel records when native authentication is requested');
assert.match(biometricService, /Security gate: biometric authentication succeeded/, 'Sentinel records successful native authentication');
assert.match(biometricService, /Security gate: biometric authentication did not complete/, 'Sentinel records cancelled or failed native authentication without exposing credential details');
assert.match(appSource, /if \(!visible && biometricEnabledState\) \{[\s\S]*?setAppLocked\(true\)/, 'enabled app lock must record diagnostics and re-lock when NOVA leaves the foreground');
assert.match(appSource, /document\.addEventListener\('visibilitychange', handleVisibility\)/);
assert.match(appSource, /\}, \[biometricEnabledState\]\)/, 'background lock listener must observe the current biometric setting, not its initial state');

const permissionsPlugin = await read('../android/app/src/main/java/com/nova/assistant/NovaPermissionsPlugin.java');
const permissionManager = await read('../src/core/permissionManager.ts');
assert.ok(permissionsPlugin.includes('Manifest.permission.RECORD_AUDIO'));
assert.ok(permissionsPlugin.includes('Manifest.permission.CAMERA'));
assert.ok(permissionsPlugin.includes('@Permission(alias = "microphone"'));
assert.ok(permissionsPlugin.includes('@Permission(alias = "camera"'));
assert.ok(permissionsPlugin.includes('result.put("microphone", statusFor("microphone"))'));
assert.ok(permissionsPlugin.includes('result.put("camera", statusFor("camera"))'));
assert.ok(permissionsPlugin.includes('"microphone".equals(name)') && permissionsPlugin.includes('"camera".equals(name)'));
assert.ok(permissionManager.includes('requestDevicePermission'));
assert.ok(permissionManager.includes('if (Capacitor.isNativePlatform())'));
assert.ok(permissionManager.includes("return (await nativePermissions.getStatuses())[name]"));
assert.ok(app.includes('requestDevicePermission(name)'));
assert.ok(app.includes('reminderNotice'));
assert.ok(app.includes('Android may delay delivery because this alarm is inexact'));


// Scheduled reminders must survive reboot, including reminders whose due time
// elapsed while the phone was powered off.
const alarmReceiver = await read('../android/app/src/main/java/com/nova/assistant/NovaAlarmReceiver.java');
const schedulerPlugin = await read('../android/app/src/main/java/com/nova/assistant/NovaSchedulerPlugin.java');
assert.ok(manifest.includes('android.intent.action.BOOT_COMPLETED'));
assert.ok(manifest.includes('android.permission.RECEIVE_BOOT_COMPLETED'));
assert.ok(alarmReceiver.includes('Intent.ACTION_BOOT_COMPLETED'));
assert.ok(alarmReceiver.includes('Intent.ACTION_MY_PACKAGE_REPLACED'), 'persisted reminders must be restored after NOVA is updated');
assert.ok(alarmReceiver.includes('SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED'), 'reminders must be reconciled after exact-alarm access changes');
assert.ok(manifest.includes('android.intent.action.MY_PACKAGE_REPLACED'), 'Android must deliver app-update recovery broadcasts');
assert.ok(manifest.includes('android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED'), 'Android must deliver exact-alarm permission change broadcasts');
assert.ok(alarmReceiver.includes('getSharedPreferences("nova_alarms"'));
assert.ok(alarmReceiver.includes('long repeatMs = Math.max(0L, alarm.optLong("repeatMs", 0L))'));
assert.ok(alarmReceiver.includes('Math.multiplyExact(intervals, repeatMs)'));
assert.ok(alarmReceiver.includes('public static boolean scheduleAlarm('));
assert.ok(alarmReceiver.includes('return true;'));
assert.ok(alarmReceiver.includes('return false;'));
assert.ok(schedulerPlugin.includes('result.put("exact", exact)'));
assert.ok(schedulerPlugin.includes('if (id <= 0)'), 'native scheduler must reject invalid reminder ids');
assert.ok(schedulerPlugin.includes('if (triggerAt <= now)'), 'native scheduler must reject past reminder times');
assert.ok(schedulerPlugin.includes('repeat < 0L || repeat >'), 'native scheduler must bound repeat intervals');
assert.ok(schedulerPlugin.includes('title.length() > 120') && schedulerPlugin.includes('body.length() > 500'), 'native scheduler must bound notification text');
assert.ok(schedulerPlugin.includes('NovaAlarmReceiver.scheduleAlarm(ctx, id, triggerAt, title, body, repeat)'), 'only the validated repeat interval may reach AlarmManager');
assert.ok(alarmReceiver.includes('alarm.put("triggerAt", triggerAt)'));
assert.ok(alarmReceiver.includes('now + 1000L'));
assert.ok(alarmReceiver.includes('EXTRA_REPEAT_MS, repeatMs'));
assert.ok(alarmReceiver.includes('getLongExtra(EXTRA_REPEAT_MS, 0L)'));
assert.ok(alarmReceiver.includes('.remove("alarm_" + id)'));
assert.ok(schedulerPlugin.includes('NovaAlarmReceiver.scheduleAlarm(ctx, id, triggerAt, title, body, repeat)'), 'only the validated repeat interval may reach AlarmManager');
assert.ok(schedulerPlugin.includes('putString(recordKey, saved.toString()).commit()'), 'persist reminder recovery data before arming Android alarm');
assert.ok(schedulerPlugin.includes('prefs.edit().remove(recordKey).commit()'), 'remove recovery data if alarm scheduling fails');
assert.ok(schedulerPlugin.includes('.edit().remove("alarm_" + id).commit()'), 'persist reminder cancellation before reporting success');
assert.ok(schedulerPlugin.includes('public void getPendingIds(PluginCall call)'), 'NOVA must be able to reconcile native reminder delivery state');
assert.ok(schedulerPlugin.includes('result.put("ids", ids)'), 'native scheduler must return pending reminder IDs');
assert.ok(alarmReceiver.includes('manager.notify(id, builder.build())'));
assert.ok(alarmReceiver.includes('NotificationManagerCompat.from(context).areNotificationsEnabled()'), 'do not treat a notification as delivered when app notifications are disabled');
assert.ok(alarmReceiver.includes('"blocked".equals(alarm.optString("state", ""))'), 'blocked reminders must stay blocked after device reboot');
assert.ok(alarmReceiver.includes('if (alarms != null) alarms.cancel(pending)'), 'blocked repeating alarms must be cancelled instead of firing repeatedly');

assert.ok(alarmReceiver.includes('existing.getImportance() == NotificationManager.IMPORTANCE_NONE'), 'do not retire reminders when their notification channel is disabled');
assert.ok(alarmReceiver.indexOf('manager.notify(id, builder.build())') < alarmReceiver.indexOf('.edit().remove("alarm_" + id).apply()'), 'one-time reminder recovery data must only be removed after notification acceptance');
const reminderService = await read('../src/services/reminderService.ts');
const schedulerService = await read('../src/services/schedulerService.ts');
assert.ok(schedulerService.includes('getPendingReminderIds()'));
assert.ok(reminderService.includes('reconcileNativeReminderStates(current, pendingIds, blockedIds)'), 'overdue native reminders must be reconciled against Android alarm state');
assert.ok(reminderService.includes("deliveryStatus === 'blocked'"), 'blocked Android notifications must not be silently re-armed or marked delivered');
assert.ok(schedulerService.includes('getBlockedReminderIds()'), 'NOVA must read blocked native reminder IDs');
assert.ok(reminderService.includes('return value === 0 ? 1 : value'), 'native reminder IDs must never be zero');
assert.ok(reminderService.includes('reminder.delivery !== \'native\''), 'only native reminders should be re-armed through Android');
assert.ok(reminderService.includes('export async function startReminderScheduler(): Promise<void>'), 'startup must await reminder reconciliation');
assert.ok(app.includes('startReminderScheduler().then(() => setReminders(loadReminders()))'), 'reminder UI must refresh after startup reconciliation');

