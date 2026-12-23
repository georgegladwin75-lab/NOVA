import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
const officeEdit = source.indexOf('// Office editing uses the original ZIP package')
const textGuard = source.indexOf("const text = attachment.text ?? ''", officeEdit)
const officeDispatch = source.indexOf('editOfficeAttachment(attachment, base, find, replace)', officeEdit)

assert.notEqual(officeEdit, -1, 'Office editing must have an explicit binary-attachment path')
assert.ok(officeDispatch > officeEdit, 'Office edit path must call the package-preserving editor')
assert.ok(textGuard > officeDispatch, 'Office edit path must run before the text-only attachment guard')
assert.match(source.slice(officeEdit, textGuard), /wordprocessingml/)
assert.match(source.slice(officeEdit, textGuard), /spreadsheetml/)
assert.match(source.slice(officeEdit, textGuard), /presentationml/)
console.log('NOVA Office binary attachment editing regression tests passed.')

for (const extension of ['docx', 'xlsx', 'pptx']) {
  const expected = '/' + String.fromCharCode(92) + '.' + extension + '$/i'
  const invalid = '/' + String.fromCharCode(92, 92) + '.' + extension + '$/i'
  assert.ok(source.includes(expected), `Office filename detection must match .${extension} extensions`)
  assert.ok(!source.includes(invalid), `Office filename detection must not require a literal backslash before .${extension}`)
}

const pptxReadStart = source.indexOf("const slideFiles = Object.keys(zip.files)");
const pptxReadEnd = source.indexOf("return extracted + (truncated", pptxReadStart);
assert.ok(pptxReadStart > -1 && pptxReadEnd > pptxReadStart, 'PPTX extraction must have a bounded extraction path');
const pptxReader = source.slice(pptxReadStart, pptxReadEnd);
assert.match(pptxReader, /aNumber - bNumber/, 'PPTX slides must be ordered numerically');
assert.match(pptxReader, /xmlDecodeText\(match\[1\]\)/, 'PPTX text entities must be decoded');
assert.match(pptxReader, /slice\(0, 100\)/, 'PPTX extraction must cap the number of slides');
assert.match(pptxReader, /charCount >= 8000/, 'PPTX extraction must cap extracted text');
assert.match(pptxReader, /ctx\.signal\.aborted/, 'PPTX extraction must honour task cancellation');
console.log('NOVA bounded PPTX extraction regression checks passed.');
