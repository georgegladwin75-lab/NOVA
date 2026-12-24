import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
const requestStart = app.indexOf("const startResponse = await apiFetch('/api/agent'")
const successfulReply = app.indexOf("if (typeof data.reply !== 'string')", requestStart)
const clearImage = app.indexOf('setSelectedImage(null)', successfulReply)
const clearFiles = app.indexOf('setSelectedFiles([])', successfulReply)
const catchBlock = app.indexOf('} catch (error) {', successfulReply)

assert.notEqual(requestStart, -1, 'the composer must submit the in-app agent request')
assert.notEqual(successfulReply, -1, 'the task result must be validated')
assert.ok(clearImage > successfulReply, 'the selected image is cleared only after a valid task reply')
assert.ok(clearFiles > successfulReply, 'selected files are cleared only after a valid task reply')
assert.ok(catchBlock > clearFiles, 'request failures happen after the success-only attachment cleanup')
assert.match(app.slice(requestStart, successfulReply), /attachments:\s*allAttachmentsForAgent/,
  'all selected attachments must be included in the agent request')


const agent = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
const deterministicRead = agent.indexOf('const asksToInspectAttachment = attachedFiles.length > 0')
const extraction = agent.indexOf("processAttachment('file-read', { file: file.name }, ctx)", deterministicRead)
const injectedContext = agent.indexOf('Do not ask the user to attach these files again.', extraction)
assert.notEqual(deterministicRead, -1, 'explicit file-inspection requests must trigger deterministic attachment reading')
assert.ok(extraction > deterministicRead, 'attached files must be extracted before the model answers')
assert.ok(agent.includes('tell me about') && agent.includes('contain|say|show'),
  'common questions about attached documents must trigger deterministic reading')
assert.ok(injectedContext > extraction, 'extracted content and attachment identity must be supplied to the model')
assert.ok(agent.includes("!/" + String.raw`\b(create|write|generate|edit|replace|convert|merge|split|rotate|compress)\b` + "/i.test(latestRequest)"),
  'file-creation and editing requests must not be diverted into read-only extraction')

const draftStore = await readFile(new URL('../src/core/attachmentDraftStore.ts', import.meta.url), 'utf8')
assert.match(app, /loadAttachmentDraft\(\)\.then/, 'saved attachment drafts are restored on app startup')
assert.match(app, /setSelectedImage\(current => current \|\| draft\.image\)/, 'recovery does not overwrite an image selected while storage is loading')
assert.match(app, /setSelectedFiles\(current => current\.length \? current : draft\.files\)/, 'recovery does not overwrite files selected while storage is loading')
assert.match(app, /saveAttachmentDraft\(selectedImage, selectedFiles\)/, 'composer attachment changes are persisted outside localStorage')
assert.match(app, /Attachment recovery: saved local attachments restored/, 'successful attachment restoration is traced in Sentinel')
assert.match(app, /clearAttachmentDraft\(\)/, 'completed requests clear the durable attachment draft')
assert.match(draftStore, /indexedDB\.open\(DB_NAME, 1\)/, 'attachment bytes are stored in IndexedDB rather than localStorage')
assert.match(draftStore, /MAX_AGE_MS = 24 \* 60 \* 60 \* 1000/, 'abandoned attachment drafts expire after 24 hours')
assert.match(draftStore, /store\.put\(draft, DRAFT_KEY\)/, 'the current attachment draft is written atomically to IndexedDB')
assert.match(draftStore, /store\.delete\(DRAFT_KEY\)/, 'empty or cleared attachment drafts are removed')
assert.match(draftStore, /Date\.now\(\) - draft\.updatedAt > MAX_AGE_MS/, 'expired attachment drafts are discarded during recovery')

console.log('NOVA attachment retention regression checks passed.')
