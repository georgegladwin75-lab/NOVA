import assert from 'node:assert/strict';
import { authorizeTool, listAvailableTools, TOOL_RISK } from '../server/jarvis/tool-policy.js';

for (const name of ['web_search', 'fetch_url', 'get_weather', 'project_inspect', 'create_pdf']) {
  assert.equal(authorizeTool(name).allowed, true, name + ' remains available in normal mode');
}
for (const name of ['draft_message', 'propose_phone_action', 'propose_windows_action']) {
  const result = authorizeTool(name);
  assert.equal(result.allowed, true, name + ' may prepare a proposal');
  assert.equal(result.requiresUserApproval, true, name + ' must remain approval-gated');
}
for (const name of ['shell_command', 'execute_code', 'browser_automation', 'send_message', 'delete_user_data', 'install_software']) {
  assert.equal(authorizeTool(name).allowed, false, name + ' is locked in normal mode');
  assert.equal(authorizeTool(name, { godModeActive: true }).allowed, true, name + ' requires explicit God Mode state');
  assert.equal(authorizeTool(name, { godModeActive: true }).requiresUserApproval, true, name + ' still requires separate per-action approval even in God Mode');
  assert.equal(authorizeTool(name, { godModeActive: true, source: 'matrix' }).allowed, false, name + ' cannot be enabled from Matrix even if a caller passes God Mode state');
  assert.equal(authorizeTool(name, { godModeActive: true, source: 'windows' }).allowed, false, name + ' cannot be enabled from a companion device');
}
assert.equal(authorizeTool('unregistered_capability').allowed, false, 'unknown tools fail closed');
assert.equal(listAvailableTools().some(x => x.risk === 'god-mode'), false, 'high-risk tools are not listed in normal mode');
assert.equal(authorizeTool('windows_status').allowed, true, 'Windows status is a safe read-only capability');
assert.equal(authorizeTool('windows_list_directory').allowed, true, 'Windows directory listing is available in normal mode');
assert.equal(authorizeTool('windows_read_file').allowed, true, 'Windows text reads are available in normal mode');
assert.equal(authorizeTool('propose_windows_action').requiresUserApproval, true, 'Windows writes and app launches require user approval');
for (const name of ['draft_message', 'propose_phone_action', 'propose_windows_action']) {
  assert.equal(authorizeTool(name, { source: 'matrix' }).allowed, false, name + ' cannot be approved from Matrix');
}
assert.equal(Object.isFrozen(TOOL_RISK), true, 'risk registry cannot be mutated at runtime');
console.log('All central tool-risk policy tests passed.');
