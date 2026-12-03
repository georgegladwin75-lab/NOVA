import assert from 'node:assert/strict';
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

assert.equal(classifyNOVAAction('web_search').requiresApproval, false);
assert.equal(classifyNOVAAction('draft_message').tier, 'prepare');
assert.equal(classifyNOVAAction('create_pdf').tier, 'local-output');
assert.equal(classifyNOVAAction('send_email').requiresApproval, true);
assert.equal(classifyNOVAAction('delete_user_file').requiresApproval, true);
assert.equal(classifyNOVAAction('unregistered_future_tool').requiresApproval, true);

console.log('NOVA core policy tests passed.');
