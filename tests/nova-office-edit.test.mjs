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

const xlsxReadStart = source.indexOf("const sheetNames = workbook.SheetNames.slice(0, 20)");
const xlsxReadEnd = source.indexOf("if (attachment.dataUrl && (attachment.mime.includes('presentationml')", xlsxReadStart);
assert.ok(xlsxReadStart > -1 && xlsxReadEnd > xlsxReadStart, 'XLSX extraction must have a bounded extraction path');
const xlsxReader = source.slice(xlsxReadStart, xlsxReadEnd);
assert.match(xlsxReader, /slice\(0, 20\)/, 'XLSX extraction must cap the number of sheets');
assert.match(xlsxReader, /usedRange\.s\.r \+ 199/, 'XLSX extraction must cap rows per sheet');
assert.match(xlsxReader, /usedRange\.s\.c \+ 49/, 'XLSX extraction must cap columns per sheet');
assert.match(xlsxReader, /encode_range\(boundedRange\)/, 'XLSX conversion must operate on the bounded cell range');
assert.match(xlsxReader, /charCount >= 8000/, 'XLSX extraction must cap total text');
assert.match(xlsxReader, /ctx\.signal\.aborted/, 'XLSX extraction must honour task cancellation');
assert.match(xlsxReader, /Spreadsheet preview limited to 20 sheets, 200 rows and 50 columns per sheet/, 'XLSX output must disclose preview limits');
console.log('NOVA bounded XLSX extraction regression checks passed.');

const parserStart = source.indexOf('function parseDelimitedRows(');
const parserEnd = source.indexOf('\nfunction delimitedCell', parserStart);
assert.ok(parserStart > -1 && parserEnd > parserStart, 'CSV/TSV parser must be present');
const parser = source.slice(parserStart, parserEnd);
assert.match(parser, /let quoted = false/, 'Parser must track quoted field state');
assert.match(parser, /char === delimiter/, 'Parser must split only on delimiters outside quoted fields');
assert.match(parser, /maxRows = 5001/, 'Parser must cap data rows plus the header');
assert.match(parser, /maxColumns = 100/, 'Parser must cap columns');
assert.match(parser, /char === '\\n' \|\| char === '\\r'/, 'Parser must support LF and CR line endings');
assert.match(parser, /char === '"' && input\[i \+ 1\] === '"'/, 'Parser must support escaped quotes');
assert.match(parser, /truncated = true/, 'Parser must report truncated input');
const csvConversionStart = source.indexOf("if (kind === 'csv-to-json' || kind === 'tsv-to-json')");
const jsonConversionStart = source.indexOf("if (kind === 'json-to-csv' || kind === 'json-to-tsv')", csvConversionStart);
assert.ok(csvConversionStart > -1 && jsonConversionStart > csvConversionStart, 'CSV and JSON conversion paths must exist');
const csvConversion = source.slice(csvConversionStart, jsonConversionStart);
assert.match(csvConversion, /usedKeys/, 'CSV conversion must make duplicate headers unique');
assert.match(csvConversion, /Math\.max\(header\.length, cells\.length\)/, 'CSV conversion must preserve extra cells beyond the header');
assert.match(csvConversion, /5,000 rows and 100 columns/, 'CSV conversion must disclose preview limits');
const jsonConversionEnd = source.indexOf("if (kind === 'text-uppercase')", jsonConversionStart);
const jsonConversion = source.slice(jsonConversionStart, jsonConversionEnd);
assert.match(jsonConversion, /rows\.slice\(0, 5000\)/, 'JSON conversion must cap row count');
assert.match(jsonConversion, /\.slice\(0, 100\)/, 'JSON conversion must cap column count');
console.log('NOVA bounded CSV/TSV conversion regression checks passed.');

const docxStart = source.indexOf("if (attachment.dataUrl && (attachment.mime.includes('wordprocessingml')");
const xlsxStart = source.indexOf("if (attachment.dataUrl && (attachment.mime.includes('spreadsheetml')", docxStart);
assert.ok(docxStart > -1 && xlsxStart > docxStart, 'DOCX extraction path must be present');
const docxReader = source.slice(docxStart, xlsxStart);
assert.match(docxReader, /mammoth\.extractRawText/, 'DOCX reader must use the document text extractor');
assert.match(docxReader, /ctx\.signal\.aborted/, 'DOCX extraction must honour cancellation');
assert.match(docxReader, /fullText\.slice\(0, 8000\)/, 'DOCX extraction must cap returned text');
assert.match(docxReader, /result\.messages/, 'DOCX parser warnings must be surfaced');
assert.match(docxReader, /image-only content/, 'DOCX empty-text response must explain image-only content');
assert.match(docxReader, /original document is unchanged/, 'DOCX preview truncation must clarify that the source is unchanged');
console.log('NOVA bounded DOCX extraction regression checks passed.');

const pdfStart = source.indexOf("if (attachment.dataUrl && (attachment.mime.toLowerCase().includes('pdf') || /\\.pdf$/i.test(attachment.name))) {");
const imageStart = source.indexOf("if (attachment.dataUrl && attachment.mime.startsWith('image/'))", pdfStart);
assert.ok(pdfStart > -1 && imageStart > pdfStart, 'PDF extraction path must be present');
const pdfReader = source.slice(pdfStart, imageStart);
assert.match(pdfReader, /pageLimit = 100/, 'PDF extraction must cap page count');
assert.match(pdfReader, /outputLimit = 8000/, 'PDF extraction must cap output size');
assert.match(pdfReader, /ctx\.signal\.aborted/, 'PDF extraction and OCR must honour cancellation');
assert.match(pdfReader, /lines\.set\(lineKey, line\)/, 'PDF extraction must group text by visual line');
assert.match(pdfReader, /item\.x - previousX > 28/, 'PDF extraction must preserve approximate table column spacing');
assert.match(pdfReader, /OCR was limited to the first 20 scanned pages/, 'PDF OCR must disclose its page limit');
assert.match(pdfReader, /page\.render\(/, 'Scanned PDF pages must be rendered before OCR');
assert.match(pdfReader, /doc\?\.destroy\?\./, 'PDF parser resources must be cleaned up');
assert.match(pdfReader, /complex PDF tables may not preserve exact cell boundaries/, 'PDF table extraction must disclose layout limitations');
console.log('NOVA bounded PDF extraction regression checks passed.');


const validationStart = source.indexOf('function attachmentDataError(');
const validationEnd = source.indexOf('function pdfAttachments(', validationStart);
assert.ok(validationStart > -1 && validationEnd > validationStart, 'attachment payload validation must be present');
const validation = source.slice(validationStart, validationEnd);
assert.match(validation, /5 \* 1024 \* 1024/, 'attachment validation must enforce the 5 MB input cap');
assert.match(validation, /base64/, 'attachment validation must require base64 data URLs');
assert.match(validation, /incomplete or damaged/, 'malformed attachment data must return a recoverable error');
assert.ok(source.includes("attachment.mime.toLowerCase().includes('pdf') || /\\.pdf$/i.test(attachment.name)"),
  'PDF extraction must recognize PDF MIME variants and .pdf filenames');
assert.match(source, /validationError = attachmentDataError\(attachment\)/, 'attachment validation must run before processing');
assert.match(source, /text files \(TXT, MD, CSV, TSV, JSON and common code formats\)/,
  'unsupported binary formats must list the supported readable file families');
assert.match(source, /This binary format is not supported for content reading yet/,
  'unsupported formats must have an explicit and actionable message');
console.log('NOVA attachment validation, PDF fallback and unsupported-format regression checks passed.');

assert.ok(source.includes('const legacyOffice =') && source.includes('(doc|xls|ppt)'),
  'legacy binary Office formats must be identified explicitly')
assert.match(source, /cannot read the older/,
  'legacy Office attachments must receive a clear format-specific explanation')
assert.match(source, /save or export it as/,
  'legacy Office feedback must give a practical conversion path')


const openDocumentStart = source.indexOf("attachment.mime.includes('opendocument')")
const openDocumentEnd = source.indexOf('const legacyOffice =', openDocumentStart)
assert.ok(openDocumentStart > -1 && openDocumentEnd > openDocumentStart,
  'ODT, ODS and ODP attachments must have a dedicated OpenDocument extraction path')
const openDocumentReader = source.slice(openDocumentStart, openDocumentEnd)
assert.match(openDocumentReader, /content\.xml/, 'OpenDocument extraction must read the package content part')
assert.match(openDocumentReader, /DOMParser/, 'OpenDocument XML must be parsed as XML')
assert.match(openDocumentReader, /parsererror/, 'malformed OpenDocument XML must fail visibly')
assert.match(openDocumentReader, /table-row/, 'ODS extraction must preserve row structure')
assert.match(openDocumentReader, /slice\(0, 200\)/, 'ODS extraction must cap row count')
assert.match(openDocumentReader, /slice\(0, 50\)/, 'ODS extraction must cap columns per row')
assert.match(openDocumentReader, /ctx\.signal\.aborted/, 'OpenDocument extraction must honour task cancellation')
assert.match(openDocumentReader, /slice\(0, 8000\)/, 'OpenDocument extraction must cap returned text')
console.log('NOVA OpenDocument extraction regression checks passed.')


const rtfHelperStart = source.indexOf('function extractRtfPlainText')
const rtfHelperEnd = source.indexOf('async function editOfficeAttachment', rtfHelperStart)
assert.ok(rtfHelperStart > -1 && rtfHelperEnd > rtfHelperStart,
  'RTF attachments must use a dedicated text extractor')
const rtfHelper = source.slice(rtfHelperStart, rtfHelperEnd)
assert.match(rtfHelper, /hiddenDestinations/, 'RTF metadata and embedded-object groups must be excluded from extracted text')
assert.match(rtfHelper, /windows-1252/, 'RTF ANSI hex escapes must be decoded')
assert.match(rtfHelper, /fallbackCharacters/, 'RTF Unicode fallback bytes must not be duplicated')
assert.match(rtfHelper, /word === 'par'/, 'RTF paragraph breaks must be preserved')
assert.match(rtfHelper, /word === 'tab'/, 'RTF tab characters must be preserved')
const rtfReaderStart = source.indexOf("attachment.mime.toLowerCase().includes('rtf')")
const rtfReaderEnd = source.indexOf("attachment.mime.includes('opendocument')", rtfReaderStart)
assert.ok(rtfReaderStart > -1 && rtfReaderEnd > rtfReaderStart,
  'RTF attachments must be detected before the OpenDocument reader')
const rtfReader = source.slice(rtfReaderStart, rtfReaderEnd)
assert.match(rtfReader, /RTF document header/, 'invalid RTF files must fail with a clear message')
assert.match(rtfReader, /slice\(0, 8000\)/, 'RTF extraction must be bounded')
assert.match(rtfReader, /ctx\.signal\.aborted/, 'RTF extraction must honour task cancellation')
console.log('NOVA RTF extraction regression checks passed.')
