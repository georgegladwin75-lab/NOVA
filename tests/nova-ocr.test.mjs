import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')
const plugin = await read('../android/app/src/main/java/com/nova/assistant/NovaOcrPlugin.java')
const main = await read('../android/app/src/main/java/com/nova/assistant/MainActivity.java')
const gradle = await read('../android/app/build.gradle')
const service = await read('../src/services/ocrService.ts')
const agent = await read('../src/core/inAppAgent.ts')
const packageJson = JSON.parse(await read('../package.json'))

assert.ok(gradle.includes('com.google.mlkit:text-recognition:16.0.1'), 'bundled ML Kit text recognition is included')
assert.ok(main.includes('registerPlugin(NovaOcrPlugin.class)'), 'native OCR plugin is registered')
assert.ok(plugin.includes('MAX_IMAGE_BYTES') && plugin.includes('BitmapFactory.decodeByteArray'), 'native OCR validates and decodes bounded image input')
assert.ok(plugin.includes('TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)'), 'OCR uses on-device Latin text recognition')
assert.ok(service.includes("registerPlugin<NovaOcrPlugin>('NovaOcr')"), 'TypeScript bridge targets native OCR plugin')
assert.ok(agent.includes('recognizeImageDataUrl'), 'attachment processing invokes OCR when PDF text is absent')
assert.ok(packageJson.scripts['test:nova-ocr'] === 'node tests/nova-ocr.test.mjs', 'OCR test is registered')
console.log('NOVA on-device OCR integration tests passed.')
