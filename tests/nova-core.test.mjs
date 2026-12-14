import assert from 'node:assert/strict';
import { TOOLS } from '../server/tools.js';
import {
  NOVA_CORE_VERSION, NOVA_DATA_POLICY, NOVA_AUTONOMY,
  getNOVAIdentityPrompt, classifyNOVAAction
} from '../server/nova-core.js';

assert.equal(NOVA_CORE_VERSION, '0.1.0');
assert.equal(NOVA_DATA_POLICY.personalDataForTraining, false);
assert.equal(NOVA_DATA_POLICY.onlineSelfTraining, false);
assert.deepEqual(NOVA_DATA_POLICY.trainingSources, ['public-licensed', 'reviewed-synthetic']);
assert.equal(NOVA_AUTONOMY.mode, 'approval');
assert.equal(NOVA_AUTONOMY.requireUserApprovalForExternalSideEffects, true);

const identity = getNOVAIdentityPrompt();
assert.match(identity, /not Qwen, Llama, Gemini/);
assert.match(identity, /Never use the user's personal conversations/);
assert.match(identity, /explicit user approval/);
assert.match(identity, /speak naturally/i);
assert.match(identity, /Fish Audio or browser speech synthesis/i);
assert.match(identity, /Never claim a live phone-line connection/i);
assert.match(identity, /only opens the phone dialer/i);
assert.match(identity, /tools explicitly supplied/i);
assert.match(identity, /Message tools create drafts; they do not send messages/i);

assert.equal(classifyNOVAAction('web_search').requiresApproval, false);
assert.equal(classifyNOVAAction('draft_message').tier, 'prepare');
assert.equal(classifyNOVAAction('create_pdf').tier, 'local-output');
assert.equal(classifyNOVAAction('send_email').requiresApproval, true);
assert.equal(classifyNOVAAction('delete_user_file').requiresApproval, true);
assert.equal(classifyNOVAAction('unregistered_future_tool').requiresApproval, true);

// Every tool exposed to the model must have an explicit policy classification.
// Unknown or newly-added tools are not silently treated as safe.
for (const tool of TOOLS) {
  const name = tool?.function?.name;
  assert.equal(typeof name, 'string', 'registered tool must have a name');
  const policy = classifyNOVAAction(name);
  assert.ok(['read', 'prepare', 'local-output'].includes(policy.tier),
    `registered tool ${name} needs an explicit safe classification or a dedicated approval route`);
  assert.equal(policy.allowedWithoutApproval, true,
    `registered tool ${name} must be explicitly safe for autonomous execution`);
}

console.log('NOVA core policy tests passed.');
