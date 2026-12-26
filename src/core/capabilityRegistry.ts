export type NOVACapabilityStatus = 'implemented' | 'partial' | 'planned'
export type NOVACapability = {
  id: string
  category: 'research' | 'files' | 'device' | 'personal' | 'communications' | 'developer' | 'agent' | 'integrations'
  name: string
  status: NOVACapabilityStatus
  tools: string[]
  detail: string
}

/**
 * Phone-side capability catalogue. Status describes shipped code paths,
 * not a promise that external credentials, permissions or devices are configured.
 */
export const NOVA_CAPABILITIES: readonly NOVACapability[] = Object.freeze([
  { id: 'web-research', category: 'research', name: 'Web search and page reading', status: 'implemented', tools: ['web_search', 'fetch_url'], detail: 'Search and read public web pages when network access is available.' },
  { id: 'research-audit', category: 'research', name: 'Research source history', status: 'partial', tools: [], detail: 'Research tracking exists; phone-side audit and evidence reporting need further integration.' },
  { id: 'image-generation', category: 'integrations', name: 'AI image generation', status: 'partial', tools: ['generate_image'], detail: 'NVIDIA FLUX image generation is integrated behind an explicit cost-aware opt-in; provider access and billing depend on the user account and require device testing.' },
  { id: 'file-ingestion', category: 'files', name: 'Attachment reading and OCR', status: 'implemented', tools: ['process_attachment', 'list_attached_files'], detail: 'Read supported text, PDF, DOCX, XLSX, PPTX and image attachments, with on-device OCR where supported.' },
  { id: 'file-editing', category: 'files', name: 'Attachment editing and conversion', status: 'partial', tools: ['process_attachment', 'edit_office_document', 'edit_pdf', 'rotate_pdf_pages'], detail: 'Selected PDF, image, text and Office operations exist; full format and layout-preserving editing is not complete.' },
  { id: 'file-creation', category: 'files', name: 'Document and media creation', status: 'implemented', tools: ['create_text_file', 'create_pdf', 'create_docx', 'create_xlsx', 'create_pptx', 'create_chart', 'create_audio'], detail: 'Create supported documents, spreadsheets, presentations, charts and audio locally.' },
  { id: 'reminders', category: 'personal', name: 'On-device reminders', status: 'implemented', tools: ['schedule_reminder', 'list_reminders', 'cancel_reminder', 'notification_status'], detail: 'Schedule, list and cancel reminders using Android notifications.' },
  { id: 'memory', category: 'personal', name: 'Local preference memory', status: 'implemented', tools: ['remember_preference'], detail: 'Save explicit, non-sensitive preferences with user intent.' },
  { id: 'knowledge-base', category: 'personal', name: 'Local knowledge base', status: 'implemented', tools: ['kb_add', 'kb_search'], detail: 'Save and search user-provided notes on device.' },
  { id: 'phone-actions', category: 'device', name: 'Android app and phone actions', status: 'partial', tools: ['open_installed_app', 'propose_phone_action', 'device_status'], detail: 'Some native actions are integrated; broader device control remains limited by Android permissions and available bridges.' },
  { id: 'app-awareness', category: 'device', name: 'Cross-app awareness and basic interaction', status: 'partial', tools: ['app_control_status', 'enable_app_control', 'inspect_active_app', 'scroll_active_app', 'tap_active_control', 'set_active_text'], detail: 'User-enabled Android Accessibility service can inspect screens, scroll, tap uniquely labelled non-sensitive controls and fill non-password fields. Sensitive actions and full app workflows are not automated.' },
  { id: 'contacts-lookup', category: 'communications', name: 'Android contacts lookup', status: 'partial', tools: ['find_contacts'], detail: 'With explicit Android Contacts permission, search names and phone numbers for resolving recipients. Calling and messaging still require separate action confirmation.' },
  { id: 'browser-handoff', category: 'device', name: 'Open webpages', status: 'implemented', tools: ['open_webpage'], detail: 'Open a user-requested page in the visible phone browser; not hidden browser automation.' },
  { id: 'pc-companion', category: 'device', name: 'Paired PC companion', status: 'planned', tools: [], detail: 'Authenticated PC pairing and remote task execution are not yet implemented.' },
  { id: 'computer-use', category: 'device', name: 'Computer and browser automation', status: 'planned', tools: [], detail: 'Interactive computer use and multi-step website automation are not yet implemented.' },
  { id: 'messaging', category: 'communications', name: 'Message and email drafting', status: 'implemented', tools: ['draft_message'], detail: 'Prepare drafts and hand them off for user-controlled sending.' },
  { id: 'google-connectors', category: 'integrations', name: 'Google Calendar and Gmail', status: 'partial', tools: [], detail: 'Server-side read-only OAuth integration exists; phone-side integration and end-to-end verification remain.' },
  { id: 'plugins', category: 'integrations', name: 'Plugin and connector packs', status: 'partial', tools: ['install_plugin', 'list_plugins'], detail: 'Local prompt/tool-hint packs exist; they do not install executable connectors.' },
  { id: 'developer-tools', category: 'developer', name: 'Developer diagnostics', status: 'partial', tools: ['audit_log', 'device_status', 'run_code'], detail: 'Local diagnostics and safe expression evaluation exist; full repository/build automation is not available on phone yet.' },
  { id: 'task-planning', category: 'agent', name: 'Multi-step planning', status: 'implemented', tools: ['plan_task', 'complete_step', 'resume_plan', 'get_task_status'], detail: 'Create and track task plans and progress.' },
  { id: 'background-agent', category: 'agent', name: 'Background agent and event monitoring', status: 'partial', tools: [], detail: 'Task lifecycle and scheduler foundations exist; robust persistent background execution and monitoring remain.' },
  { id: 'data-analysis', category: 'research', name: 'Data analysis', status: 'partial', tools: ['calculate', 'convert_units', 'text_stats', 'create_chart'], detail: 'Calculations and basic charts exist; broader dataset analysis and spreadsheet workflows remain.' },
  { id: 'privacy-tools', category: 'personal', name: 'Privacy utilities and encrypted vault', status: 'implemented', tools: ['redact_text', 'vault_save', 'vault_get', 'hash_text', 'generate_password'], detail: 'Local redaction, hashing, password generation and encrypted secret storage are available.' }
])

export function listNOVACapabilities(filter: { category?: string; status?: string; query?: string } = {}): NOVACapability[] {
  const category = String(filter.category ?? '').trim().toLowerCase()
  const status = String(filter.status ?? '').trim().toLowerCase()
  const query = String(filter.query ?? '').trim().toLowerCase()
  return NOVA_CAPABILITIES.filter((item) =>
    (!category || item.category === category) &&
    (!status || item.status === status) &&
    (!query || [item.id, item.name, item.detail, ...item.tools].join(' ').toLowerCase().includes(query))
  ).map((item) => ({ ...item, tools: [...item.tools] }))
}

export function getNOVACapabilitySummary() {
  const counts = { implemented: 0, partial: 0, planned: 0 }
  for (const item of NOVA_CAPABILITIES) counts[item.status] += 1
  return { total: NOVA_CAPABILITIES.length, ...counts }
}
