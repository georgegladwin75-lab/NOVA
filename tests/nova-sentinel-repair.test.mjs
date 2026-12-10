import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  createRepairProposal,
  createRepairProposalFromChanges,
  listRepairProposals
} from '../server/sentinel-repair.js'

const target = 'src/services/api.ts'
const original = await readFile(new URL('../src/services/api.ts', import.meta.url), 'utf8')
const repairSource = await readFile(new URL('../server/sentinel-repair.js', import.meta.url), 'utf8')

// Exact, unique edits may be proposed, but proposal creation never edits the source.
{
  const proposal = await createRepairProposalFromChanges({
    filePath: target,
    changes: [{
      find: 'const DEFAULT_TIMEOUT_MS = 60000',
      replace: 'const DEFAULT_TIMEOUT_MS = 61000'
    }],
    explanation: 'Test-only proposal; do not apply.'
  })
  assert.equal(proposal.status, 'awaiting_approval')
  assert.equal(proposal.filePath, target)
  assert.ok(proposal.proposed.includes('const DEFAULT_TIMEOUT_MS = 61000'))
  assert.equal(await readFile(new URL('../src/services/api.ts', import.meta.url), 'utf8'), original)
}

// Ambiguous and missing matches are rejected instead of guessing.
{
  await assert.rejects(
    createRepairProposalFromChanges({
      filePath: target,
      changes: [{ find: 'export function', replace: 'export const    ' }],
      explanation: 'Ambiguous test'
    }),
    /did not match exactly once/
  )
  await assert.rejects(
    createRepairProposalFromChanges({
      filePath: target,
      changes: [{ find: 'this text is not present in the source file', replace: 'replacement' }],
      explanation: 'Missing-match test'
    }),
    /did not match exactly once/
  )
}

// Credentials and the protected API-token header cannot be introduced or removed.
{
  await assert.rejects(
    createRepairProposal({
      filePath: target,
      content: original + '\n// api_key=sentinel-test-secret-value\n',
      explanation: 'Credential rejection test',
      expectedOriginal: original
    }),
    /credential or private key/
  )
  await assert.rejects(
    createRepairProposal({
      filePath: target,
      content: original.replace("'x-nova-token'", "'removed-token-header'"),
      explanation: 'Protected marker test',
      expectedOriginal: original
    }),
    /protected security logic/
  )
}

// A caller cannot escape the repair allowlist.
{
  await assert.rejects(
    createRepairProposal({
      filePath: '../../package.json',
      content: '{}',
      explanation: 'Path traversal test'
    }),
    /not permitted/
  )
}

assert.ok(repairSource.includes('REPAIRABLE_FILES.includes(p)'), 'repairs must stay within the explicit file allowlist')
assert.ok(repairSource.includes('if (current !== item.proposed)'), 'rollback must refuse to overwrite changed source')
assert.ok(repairSource.includes('if (latest !== item.proposed)'), 'rollback must recheck source immediately before replacement')

const items = listRepairProposals()
assert.ok(items.some(item => item.status === 'awaiting_approval'))
console.log('NOVA Sentinel repair safety tests passed.')
