import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const registry = await readFile(new URL('../src/core/capabilityRegistry.ts', import.meta.url), 'utf8')
const agent = await readFile(new URL('../src/core/inAppAgent.ts', import.meta.url), 'utf8')
assert.match(registry, /export const NOVA_CAPABILITIES/)
assert.match(registry, /export function listNOVACapabilities/)
assert.match(registry, /export function getNOVACapabilitySummary/)
assert.match(agent, /nova_capability_catalog/)
assert.match(agent, /listNOVACapabilities/)
assert.match(agent, /getNOVACapabilitySummary/)
for (const status of ['implemented', 'partial', 'planned']) assert.ok(registry.includes(status))

const registeredTools = [...registry.matchAll(/tools:\\s*\\[([^\\]]*)\\]/g)]
  .flatMap((match) => [...match[1].matchAll(/'([^']+)'/g)].map((tool) => tool[1]))
const agentTools = new Set([...agent.matchAll(/fn\\(\\s*'([^']+)'/g)].map((match) => match[1]))
const missingTools = [...new Set(registeredTools)].filter((tool) => !agentTools.has(tool))
assert.deepEqual(missingTools, [], 'every phone capability tool advertised by the registry must exist in the in-app agent tool catalogue')

console.log('NOVA phone-side capability registry integration checks passed.')
