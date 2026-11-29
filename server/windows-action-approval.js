const TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'json', 'xml']);
const WINDOWS_APPS = new Set(['notepad', 'calculator', 'explorer', 'settings']);

export function normalizeApprovedWindowsAction(kind, params = {}) {
  if (kind === 'windows_create_text_file') {
    const path = typeof params.path === 'string' ? params.path.trim() : '';
    const content = typeof params.content === 'string' ? params.content : '';
    const extension = /\\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
    if (!path || path.length > 1024 || path.includes('\\0')) throw new Error('A valid Windows file path is required.');
    if (!extension || !TEXT_EXTENSIONS.has(extension)) throw new Error('Only .txt, .md, .csv, .json and .xml files can be created.');
    if (content.length > 20000 || content.includes('\\0')) throw new Error('File content must be at most 20,000 characters and contain no null bytes.');
    return { action: 'create_text_file', args: { path, content } };
  }
  if (kind === 'windows_open_app') {
    const app = typeof params.app === 'string' ? params.app.trim().toLowerCase() : '';
    if (!WINDOWS_APPS.has(app)) throw new Error('Choose Notepad, Calculator, File Explorer or Windows Settings.');
    return { action: 'open_app', args: { app } };
  }
  throw new Error('This Windows action is not supported.');
}
