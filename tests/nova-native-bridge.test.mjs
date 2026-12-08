import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

const [runtime, plugin, modelStore, jni, cmake, nativeBuild, ui, service] = await Promise.all([
  read('../android/app/src/main/java/com/nova/assistant/NativeLlamaRuntime.java'),
  read('../android/app/src/main/java/com/nova/assistant/NovaInferencePlugin.java'),
  read('../android/app/src/main/java/com/nova/assistant/NovaModelStorePlugin.java'),
  read('../android/app/src/main/cpp/nova_llama_jni.cpp'),
  read('../android/app/src/main/cpp/CMakeLists.txt'),
  read('../tools/build-llama-android.sh'),
  read('../src/App.tsx'),
  read('../src/services/onDeviceModels.ts'),
])

for (const library of ['ggml-base', 'ggml-cpu', 'ggml', 'llama', 'nova_llama_jni']) {
  assert.ok(runtime.includes(`System.loadLibrary("${library}")`), `runtime loads ${library}`)
}

for (const method of ['nativeLoad', 'nativeGenerate', 'nativeCancel', 'nativeResetCancel', 'nativeUnload']) {
  assert.ok(new RegExp(`native\\s+[^\\s]+\\s+${method}\\(`).test(runtime), `Java declares ${method}`)
  assert.ok(jni.includes(`NativeLlamaRuntime_${method}`), `JNI implements ${method}`)
}

for (const method of ['getRuntimeStatus', 'loadModel', 'generate', 'cancelGeneration', 'unloadModel']) {
  assert.ok(plugin.includes(`void ${method}(PluginCall call)`), `Capacitor plugin exposes ${method}`)
}

assert.ok(plugin.includes('getCanonicalFile()'), 'model path is canonicalized')
assert.ok(plugin.includes("magic[0] != 'G'"), 'GGUF magic is checked before loading')
assert.ok(plugin.includes('maxTokens > MAX_OUTPUT_TOKENS'), 'output token limit is enforced')
assert.ok(plugin.includes('NativeLlamaRuntime.nativeResetCancel(handle)'), 'cancellation is reset before each generation')
assert.ok(plugin.includes('operationActive.compareAndSet(false, true)'), 'load, generate and unload reserve a single native lifecycle operation')
assert.ok(plugin.includes('operationActive.set(false)'), 'native lifecycle operation reservations are released');
assert.ok(jni.includes('llama_memory_clear(llama_get_memory(session->context), true)'), 'KV memory is cleared between prompts')
assert.ok(jni.includes('llama_chat_apply_template'), 'model chat template is applied')
assert.ok(!jni.includes('&message'), 'chat-template retry does not reference an undefined message')
assert.ok(jni.includes('llama_chat_apply_template(tmpl, messages, 2, true'), 'chat-template retry preserves NOVA system instructions')
assert.ok(jni.includes('You are NOVA'), 'local model receives NOVA identity instructions')
assert.ok(jni.includes('env->GetStringChars(value, nullptr)'), 'Java prompts are converted from UTF-16 to standard UTF-8')
assert.ok(jni.includes('0x10000 + ((codepoint - 0xD800) << 10)'), 'supplementary Unicode characters are encoded correctly')
assert.ok(!jni.includes('GetStringUTFChars'), 'JNI does not use modified UTF-8 for model prompts')
assert.ok(jni.includes('if (tmpl == nullptr) return nullptr;'), 'models without a chat template fail safely')
assert.ok(cmake.includes('lib${required_lib}.so'), 'CMake verifies all shared library inputs')
assert.ok(nativeBuild.includes('1579b02545274244eb159d204218d8dfab37baf0'), 'Android native build pins llama.cpp')
assert.ok(nativeBuild.includes('LLAMA_CPP_LICENSE'), 'APK includes llama.cpp license notice')
assert.ok(service.includes('generateNativeResponse'), 'TypeScript service exposes local generation')
assert.ok(service.includes('bytesPerSecond'), 'download progress exposes transfer speed');
assert.ok(ui.includes("controller.signal.addEventListener('abort', cancelLocalGeneration"), 'chat cancellation is wired to native local inference')
assert.ok(ui.includes('void cancelNativeGeneration().catch'), 'stopping a local chat requests native cancellation')
assert.ok(ui.includes('controller.signal.removeEventListener(\'abort\', cancelLocalGeneration)'), 'local cancellation listener is cleaned up after the request');
assert.ok(modelStore.includes('nova-qwen-download.partial'), 'model download retains a partial file for resuming');
assert.ok(modelStore.includes('setRequestProperty("Range"'), 'model downloader requests the remaining byte range');
assert.ok(modelStore.includes('setRequestProperty("If-Range"'), 'model downloader validates resumed content with ETag');
assert.ok(modelStore.includes('bytesPerSecond'), 'native downloader reports live transfer speed');
assert.ok(ui.includes('remainingSeconds'), 'Settings displays estimated remaining download time');
assert.ok(ui.includes('Generate locally'), 'Settings exposes local generation test control')

console.log('NOVA native bridge wiring tests passed.')
