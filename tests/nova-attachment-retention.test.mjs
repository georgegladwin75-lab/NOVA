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

console.log('NOVA attachment retention regression checks passed.')
