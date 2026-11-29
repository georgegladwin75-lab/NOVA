import crypto from 'node:crypto';

const tasks = new Map();
const online = new Map();
const ALLOWED_ACTIONS = new Set(['system_status', 'list_directory', 'read_file', 'create_text_file', 'open_app']);
const CREATE_EXTENSIONS = new Set(['txt', 'md', 'csv', 'json', 'xml']);
const WINDOWS_APPS = new Set(['notepad', 'calculator', 'explorer', 'settings']);
const MAX_PENDING_PER_DEVICE = 10;
const MAX_RESULT_BYTES = 128 * 1024;

function normalizeArgs(action, args) {
  if (action === 'system_status') return {};
  if (action === 'open_app') {
    const app = typeof args?.app === 'string' ? args.app.trim().toLowerCase() : '';
    if (!WINDOWS_APPS.has(app)) throw new Error('Choose an allowlisted Windows app: notepad, calculator, explorer or settings.');
    return { app };
  }
  const path = typeof args?.path === 'string' ? args.path.trim() : '';
  if (!path || path.length > 1024 || path.includes('\\0')) throw new Error('A valid Windows path is required.');
  if (action === 'create_text_file') {
    const extension = /\\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
    const content = typeof args?.content === 'string' ? args.content : '';
    if (!extension || !CREATE_EXTENSIONS.has(extension)) throw new Error('Windows Companion can create only .txt, .md, .csv, .json or .xml files.');
    if (content.length > 20000 || content.includes('\\0')) throw new Error('Text content must be at most 20,000 characters and contain no null bytes.');
    return { path, content };
  }
  return { path };
}

export function isWindowsDeviceOnline(deviceId) {
  const seen = online.get(deviceId) || 0;
  return Date.now() - seen < 30000;
}

export function takeWindowsTask(deviceId) {
  online.set(deviceId, Date.now());
  for (const task of tasks.values()) {
    if (task.deviceId === deviceId && task.status === 'queued') {
      task.status = 'running';
      return { id: task.id, action: task.action, args: task.args };
    }
  }
  return null;
}

export function completeWindowsTask(deviceId, id, result) {
  const task = tasks.get(id);
  if (!task || task.deviceId !== deviceId || task.status !== 'running') return false;
  let safeResult = result ?? null;
  let serialized;
  try { serialized = JSON.stringify(safeResult); } catch { serialized = ''; }
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > MAX_RESULT_BYTES) {
    safeResult = { error: 'Windows Companion result exceeded the 128 KB limit.' };
  }
  task.resolve(safeResult);
  return true;
}

export function requestWindowsTask(deviceId, action, args = {}, { timeoutMs = 30000 } = {}) {
  if (!ALLOWED_ACTIONS.has(action)) return Promise.resolve({ error: 'This Windows action is not allowed.' });
  let normalized;
  try { normalized = normalizeArgs(action, args); }
  catch (error) { return Promise.resolve({ error: error.message }); }
  const pendingForDevice = [...tasks.values()].filter(task => task.deviceId === deviceId).length;
  if (pendingForDevice >= MAX_PENDING_PER_DEVICE) return Promise.resolve({ error: 'Too many Windows tasks are already waiting.' });

  const id = crypto.randomUUID();
  return new Promise(resolve => {
    let timer;
    const task = {
      id, deviceId, action, args: normalized, status: 'queued', createdAt: Date.now(),
      resolve: result => {
        clearTimeout(timer);
        tasks.delete(id);
        resolve(result);
      }
    };
    timer = setTimeout(() => {
      if (tasks.get(id) === task) {
        tasks.delete(id);
        resolve({ error: 'Windows Companion did not respond before the task timed out.' });
      }
    }, Math.max(1000, Math.min(60000, Number(timeoutMs) || 30000)));
    timer.unref?.();
    tasks.set(id, task);
  });
}

export function _resetWindowsTasksForTests() {
  for (const task of tasks.values()) task.resolve({ error: 'Windows task queue reset.' });
  tasks.clear();
  online.clear();
}
