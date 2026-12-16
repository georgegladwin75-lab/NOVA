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
  await assert.rejects(access(new URL(path, import.meta.url)), undefined, path + ' is retired')
}

assert.match(main, /registerPlugin\(NovaWakeWordPlugin\.class\)/, 'wake-word plugin remains registered')
assert.match(main, /registerPlugin\(NovaDevicePlugin\.class\)/, 'device plugin remains registered')
assert.match(main, /registerPlugin\(NovaSchedulerPlugin\.class\)/, 'scheduler plugin remains registered')
assert.doesNotMatch(main, /NovaInferencePlugin|NovaModelStorePlugin/)
assert.doesNotMatch(gradle, /externalNativeBuild|cmake|abiFilters/)
assert.doesNotMatch(workflow, /ANDROID_NDK|cmake;|llama\.cpp|build-llama-android/)
assert.doesNotMatch(app, /chatMode|nativeInferenceStatus|Phone model library|Generate locally|nova-chat-mode/)

console.log('NOVA phone-only Android bridge retirement tests passed.')
