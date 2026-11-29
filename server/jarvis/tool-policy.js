// Central tool-risk policy. Unknown capabilities fail closed.
// God Mode sessions are managed by server/jarvis/god-mode.js, never by model instructions.
export const TOOL_RISK = Object.freeze({
  project_inspect: 'safe',
  windows_status: 'safe',
  windows_list_directory: 'safe',
  windows_read_file: 'safe',
  web_search: 'safe',
  fetch_url: 'safe',
  research_audit: 'safe',
  get_weather: 'safe',
  get_datetime: 'safe',
  show_cards: 'safe',
  find_files: 'safe',
  list_calendar_events: 'safe',
  search_gmail: 'safe',
  create_text_file: 'safe',
  create_pdf: 'safe',
  create_docx: 'safe',
  create_xlsx: 'safe',
  create_pptx: 'safe',
  create_chart: 'safe',
  generate_image: 'safe',
  create_audio: 'safe',
  draft_message: 'approval',
  propose_phone_action: 'approval',
  propose_windows_action: 'approval',
  // Reserved high-risk capabilities. They must never be exposed in normal mode.
  shell_command: 'god-mode',
  execute_code: 'god-mode',
  browser_automation: 'god-mode',
  send_message: 'god-mode',
  delete_user_data: 'god-mode',
  install_software: 'god-mode',
});

export function authorizeTool(name, { godModeActive = false, source = 'app' } = {}) {
  const risk = TOOL_RISK[name];
  if (!risk) return { allowed: false, risk: 'unknown', reason: 'Unknown tool is blocked by the central capability policy.' };
  if (risk === 'approval' && source === 'matrix') {
    return { allowed: false, risk, reason: 'This action needs review and approval in the NOVA app. It cannot be approved from Matrix.' };
  }
  if (risk === 'god-mode' && source !== 'app') {
    return { allowed: false, risk, reason: 'God Mode capabilities can only be considered from an explicitly activated NOVA app session.' };
  }
  if (risk === 'god-mode' && godModeActive !== true) {
    return { allowed: false, risk, reason: 'This capability is locked. Explicit God Mode activation is required.' };
  }
  return {
    allowed: true,
    risk,
    requiresUserApproval: risk === 'approval' || risk === 'god-mode',
  };
}

export function listAvailableTools({ godModeActive = false } = {}) {
  return Object.entries(TOOL_RISK)
    .filter(([, risk]) => risk !== 'god-mode' || godModeActive === true)
    .map(([name, risk]) => ({ name, risk }));
}
