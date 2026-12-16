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

console.log('NOVA phone-only Android bridge retirement tests passed.')
