import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')
const main = await read('../android/app/src/main/java/com/nova/assistant/MainActivity.java')
const gradle = await read('../android/app/build.gradle')
const workflow = await read('../.github/workflows/nova-phone-only-android.yml')
const app = await read('../src/App.tsx')

for (const path of [
  '../android/app/src/main/java/com/nova/assistant/NativeLlamaRuntime.java',
  '../android/app/src/main/java/com/nova/assistant/NovaInferencePlugin.java',
  '../android/app/src/main/java/com/nova/assistant/NovaModelStorePlugin.java',
  '../android/app/src/main/cpp/nova_llama_jni.cpp',
  '../android/app/src/main/cpp/CMakeLists.txt',
  '../src/services/onDeviceModels.ts',
  '../tools/build-llama-android.sh',
]) {
  await assert.rejects(access(new URL(path, import.meta.url)), path + ' is retired')
}

assert.ok(main.includes('registerPlugin(NovaWakeWordPlugin.class)'), 'wake-word plugin remains registered')
assert.ok(main.includes('registerPlugin(NovaDevicePlugin.class)'), 'device plugin remains registered')
assert.ok(main.includes('registerPlugin(NovaSchedulerPlugin.class)'), 'scheduler plugin remains registered')
assert.ok(!main.includes('NovaInferencePlugin') && !main.includes('NovaModelStorePlugin'))
assert.ok(!gradle.includes('externalNativeBuild') && !gradle.includes('cmake') && !gradle.includes('abiFilters'))
assert.ok(!workflow.includes('ANDROID_NDK') && !workflow.includes('llama.cpp') && !workflow.includes('build-llama-android'))
for (const retired of ['chatMode', 'nativeInferenceStatus', 'Phone model library', 'Generate locally', 'nova-chat-mode']) {
  assert.ok(!app.includes(retired), 'App.tsx no longer contains ' + retired)
}

const capacitorConfig = JSON.parse(await read('../capacitor.config.json'));
assert.equal(capacitorConfig.plugins?.CapacitorHttp?.enabled, true, 'native HTTP fetch patch is enabled to bypass WebView CORS for provider APIs');

console.log('NOVA phone-only Android bridge retirement tests passed.')


const apiSource = await read('../src/services/api.ts');
const localApiSource = await read('../src/core/localApi.ts');
assert.ok(!apiSource.includes('VITE_API_BASE_URL') && !apiSource.includes('nova-api-base-url'), 'phone-only API has no remote server configuration');
assert.ok(!apiSource.includes('nova-token'), 'phone-only API has no stale server token');
assert.ok(localApiSource.includes('FEATURE_NOT_AVAILABLE_IN_PHONE_BUILD'), 'unsupported routes return a stable 501 contract');
assert.ok(!localApiSource.includes('falls through to the configured NOVA server'), 'local API docs match phone-only behavior');
assert.ok(!app.includes('/api/google/') && !app.includes('/api/memory/extract'), 'UI has no unfinished server-only integrations');
assert.ok(!app.includes('nova-token') && !app.includes('memoryCloudConsent'), 'UI has no removed remote-server settings');

assert.ok(!app.includes('ClaimReviewPanel') && !app.includes('ReviewedKnowledgePanel'), 'unfinished server-backed review panels are not mounted');
assert.ok(!app.includes('SecurityPanel'), 'server-only security panel is not mounted');
assert.ok(app.includes('SentinelPanel'), 'local Sentinel diagnostics panel is mounted');
assert.ok(!app.includes('/api/drafts/history') && !app.includes('/api/knowledge/reviews'), 'no unfinished server-only history routes are exposed');


const fileFactory = await read('../src/core/inAppFiles.ts');
const nativeShell = await read('../src/services/nativeShell.ts');
assert.ok(fileFactory.includes('const url = await toDataUrl(blob)'), 'generated files travel as self-contained data URLs, not document-scoped blob URLs');
assert.ok(nativeShell.includes('function dataUrlToBlob'), 'native bridge decodes generated data URLs without fetch');
assert.ok(nativeShell.includes("? dataUrlToBlob(file.url)"), 'native file opening handles data URLs directly');
assert.ok(nativeShell.includes('MAX_OPEN_BYTES'), 'native file opening enforces its byte limit');


const shellPlugin = await read('../android/app/src/main/java/com/nova/assistant/NovaShellPlugin.java');
const filePaths = await read('../android/app/src/main/res/xml/file_paths.xml');
assert.ok(shellPlugin.includes('ClipData.newRawUri(safeName, uri)'), 'native file chooser carries the FileProvider URI in ClipData');
assert.ok(shellPlugin.includes('chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)'), 'URI read permission is granted on the chooser itself');
assert.ok(shellPlugin.includes('view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)'), 'URI read permission remains on the target viewer intent');
assert.ok(filePaths.includes('<cache-path name="nova_cache" path="nova-open/"'), 'FileProvider exposes only NOVA generated-file cache');


const webViewDiagnostics = await read('../android/app/src/main/java/com/nova/assistant/NovaWebViewDiagnosticsPlugin.java')
const sentinelPanel = await read('../src/components/SentinelPanel.tsx')
assert.ok(main.includes('registerPlugin(NovaWebViewDiagnosticsPlugin.class)'), 'native WebView diagnostics plugin is registered')
assert.ok(main.includes('Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q'), 'renderer monitoring is guarded to Android 10+')
assert.ok(main.includes('setWebViewRenderProcessClient'), 'renderer responsiveness is monitored without replacing WebViewClient')
assert.ok(main.includes('setMediaPlaybackRequiresUserGesture(false)'), 'NOVA audio playback is enabled for asynchronous WebView TTS playback');
assert.ok(main.includes('onRenderProcessUnresponsive') && main.includes('onRenderProcessResponsive'), 'both renderer health transitions are captured')
assert.ok(webViewDiagnostics.includes('MAX_EVENTS = 50'), 'native diagnostic history is bounded')
assert.ok(webViewDiagnostics.includes('SharedPreferences'), 'native diagnostics survive WebView reloads')
assert.ok(webViewDiagnostics.includes('timestamp.setTimeZone(TimeZone.getTimeZone("UTC"))'), 'native diagnostic timestamps are genuinely UTC')
assert.ok(webViewDiagnostics.includes('public void getEvents') && webViewDiagnostics.includes('public void clear'), 'native diagnostics can be exported and cleared')
assert.ok(sentinelPanel.includes("registerPlugin<NativeWebViewDiagnostics>('NovaWebViewDiagnostics')"), 'Sentinel reads native WebView events')
assert.ok(sentinelPanel.includes('nativeEvents = Array.isArray(result.events)'), 'Sentinel merges native and JavaScript events')
assert.ok(sentinelPanel.includes('await NativeDiagnostics.clear()'), 'Sentinel clears native diagnostic history')

assert.ok(main.includes('addWebViewListener(new WebViewListener()'), 'renderer termination is observed through Capacitor listener')
assert.ok(main.includes('onRenderProcessGone(WebView view'), 'native renderer process termination is captured')
assert.ok(main.includes('renderer process gone; reason='), 'native diagnostics record renderer crash versus system kill')
assert.ok(main.includes('return false;'), 'NOVA does not falsely claim renderer recovery')

const manifest = await read('../android/app/src/main/AndroidManifest.xml');
const messageExtras = await read('../src/components/MessageExtras.tsx');
assert.ok(shellPlugin.includes('runOnUiThread'), 'Android launches the external file handoff on the UI thread');
assert.ok(shellPlugin.includes('queryIntentActivities(view'), 'Android checks for a compatible file viewer');
assert.ok(shellPlugin.includes('Intent.ACTION_SEND'), 'Android offers a share-sheet fallback when no viewer is installed');
assert.ok(shellPlugin.includes('The file was created, but Android has no app available'), 'missing file handlers produce an actionable error');
assert.ok(manifest.includes('<action android:name="android.intent.action.VIEW" />') && manifest.includes('<data android:mimeType="*/*" />'), 'Android package visibility includes file viewers');
assert.ok(manifest.includes('<action android:name="android.intent.action.SEND" />'), 'Android package visibility includes share handlers');
assert.ok(messageExtras.includes('Preparing file for Android'), 'file card shows opening progress');
assert.ok(messageExtras.includes('Android received the file'), 'file card confirms handoff only after native bridge resolves');

const wakeWordService = await read('../android/app/src/main/java/com/nova/assistant/NovaWakeWordService.java')
const phoneServerService = await read('../android/app/src/main/java/com/nova/assistant/NovaPhoneServerService.java')
assert.ok(wakeWordService.includes('return START_NOT_STICKY'), 'wake-word listening must never be resurrected automatically after process death')
assert.ok(phoneServerService.includes('return START_NOT_STICKY'), 'phone-server mode must never be resurrected automatically after process death')
assert.ok(manifest.includes('android:name=".NovaWakeWordService"') && manifest.includes('android:stopWithTask="true"'), 'wake-word service stops when the user dismisses NOVA')
assert.ok(manifest.includes('android:name=".NovaPhoneServerService"'), 'phone-server service remains explicitly declared')
console.log('NOVA opt-in background service lifecycle checks passed.')
