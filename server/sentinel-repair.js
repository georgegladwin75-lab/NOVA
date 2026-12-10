import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from './paths.js';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKUPS = path.join(DATA_DIR, 'sentinel-backups');
const proposals = new Map();
const MAX_PROPOSALS = 20;
const MAX_CONTENT = 1024 * 1024;
const EXPIRY = 30 * 60 * 1000;

function allowed(relative) {
  const p = relative.replace(/\\/g, '/');
  return REPAIRABLE_FILES.includes(p);
}

function safeId(id) {
  return typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
}

async function targetFor(relative) {
  if (typeof relative !== 'string' || !allowed(relative))
    throw new Error('This file is not permitted for automatic repair.');

  const target = path.resolve(PROJECT, relative);
  const rel = path.relative(PROJECT, target);

  if (!rel || rel.startsWith('..') || path.isAbsolute(rel))
    throw new Error('Invalid repair path.');

  const real = await fs.realpath(target);
  const realRelative = path.relative(PROJECT, real);

  if (!realRelative || realRelative.startsWith('..') || path.isAbsolute(realRelative))
    throw new Error('Repair path resolves outside the project.');

  const stat = await fs.stat(real);
  if (!stat.isFile()) throw new Error('Repair target is not a regular file.');

  return { target: real, relative: rel };
}

function cleanText(value, max = 1000) {
  return String(value ?? '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/(api[_-]?key|token|secret|password)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .slice(0, max);
}


const REPAIRABLE_FILES = [
  'server.js',
  'server/agent.js',
  'server/tools.js',
  'src/App.tsx',
  'src/services/api.ts',
  'src/services/agentActions.ts',
  'src/services/deviceActions.ts',
  'src/services/fishAudioService.ts',
  'src/services/gestureService.ts',
  'src/services/speechService.ts',
  'src/services/voiceService.ts',
  'src/services/wakeWordService.ts',
  'src/core/activityLogger.ts',
  'src/core/config.ts',
  'src/core/createId.ts',
  'src/core/memoryManager.ts',
  'src/core/permissionManager.ts',
  'src/core/platformManager.ts',
  'src/core/settingsManager.ts',
  'src/core/storageManager.ts'
];

function redactSource(source) {
  return source
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|token|secret|password)\s*[:=]\s*['"])[^'"]+/gi, '$1[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, '[REDACTED]');
}

export async function getSentinelRepairContext(error) {
  const terms = `${error?.source || ''} ${error?.operation || ''} ${error?.category || ''} ${error?.message || ''}`
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(term => term.length >= 3);

  const ranked = REPAIRABLE_FILES.map(filePath => {
    let score = 0;
    const lower = filePath.toLowerCase();
    for (const term of terms) {
      if (lower.includes(term)) score += 5;
    }
    if (error?.source === 'tool' && filePath === 'server/tools.js') score += 25;
    if (error?.source === 'agent' && filePath === 'server/agent.js') score += 25;
    if (error?.source === 'frontend' && filePath === 'src/App.tsx') score += 30;
    if (error?.source === 'sentinel' && filePath === 'server.js') score += 25;
    if (String(error?.operation || '').includes('provider') && filePath === 'server/agent.js') score += 30;
    if (/api|route|request|middleware/.test(String(error?.operation || '').toLowerCase()) && filePath === 'server.js') score += 20;
    return { filePath, score };
  }).sort((a, b) => b.score - a.score);

  const selected = [];
  let total = 0;
  for (const item of ranked) {
    try {
      const full = path.join(PROJECT, item.filePath);
      const source = redactSource(await fs.readFile(full, 'utf8'));
      if (source.length > 60000 || total + source.length > 90000) continue;
      selected.push(`===== FILE: ${item.filePath} =====\n${source}`);
      total += source.length;
      if (selected.length >= 4) break;
    } catch {}
  }

  if (!selected.length) throw new Error('No eligible project source files could be inspected.');
  return selected.join('\n\n');
}


export async function createRepairProposalFromChanges({ filePath, changes, explanation }) {
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > 12) {
    throw new Error('AI repair must contain between 1 and 12 exact code changes.');
  }

  const { target, relative } = await targetFor(filePath);
  const original = await fs.readFile(target, 'utf8');
  let proposed = original;

  for (const change of changes) {
    if (!change || typeof change.find !== 'string' ||
        typeof change.replace !== 'string' ||
        change.find.length < 12 || change.find.length > 12000 ||
        change.replace.length > 12000) {
      throw new Error('AI returned an invalid code change.');
    }

    const first = proposed.indexOf(change.find);
    if (first < 0 || proposed.indexOf(change.find, first + change.find.length) >= 0) {
      throw new Error('AI code change did not match exactly once. No repair was created.');
    }
    proposed = proposed.slice(0, first) + change.replace +
      proposed.slice(first + change.find.length);
    if (proposed.length > MAX_CONTENT) throw new Error('Proposed file is too large.');
  }

  return createRepairProposal({
    filePath: relative,
    content: proposed,
    explanation,
    expectedOriginal: original
  });
}

export function getRepairProposal(id) {
  if (!safeId(id)) return null;
  const item = proposals.get(id);
  if (!item) return null;
  return {
    id: item.id,
    filePath: item.filePath,
    explanation: item.explanation,
    status: item.status,
    original: item.original,
    proposed: item.proposed,
    createdAt: item.createdAt,
    verification: item.verification || null
  };
}

function validateProposalSafety(relative, original, proposed) {
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{24,}|Bearer\\s+[A-Za-z0-9._~+/=-]{20,}|(?:api[_-]?key|access[_-]?token|secret|password)\\s*[:=]\\s*['\"]?[A-Za-z0-9._~+/=-]{8,}/i.test(proposed)) {
    throw new Error('Repair rejected: proposed code appears to contain a credential or private key.');
  }

  const dangerous = [/\beval\s*\(/g, /\bnew\s+Function\s*\(/g, /child_process/g, /\bexecSync\s*\(/g, /\bspawn\s*\(/g, /shell\s*:\s*true/g];
  for (const pattern of dangerous) {
    const before = (original.match(pattern) || []).length;
    const after = (proposed.match(pattern) || []).length;
    if (after > before) throw new Error('Repair rejected: proposed code adds a restricted execution capability.');
  }

  const protectedMarkers = {
    'server.js': ['timingSafeEqual', 'NOVA_TOKEN.length < 16'],
    'server/tools.js': ['isPrivateAddress', 'Blocked: address is private or non-public'],
    'src/services/api.ts': ['x-nova-token']
  };
  for (const marker of protectedMarkers[relative] || []) {
    if (original.includes(marker) && !proposed.includes(marker)) {
      throw new Error(`Repair rejected: it removes protected security logic (${marker}).`);
    }
  }

  if (relative === 'server.js') {
    const startMarker = '// ---------- security: access token + rate limit ----------';
    const endMarker = "app.get('/api/status'";
    const oldStart = original.indexOf(startMarker);
    const oldEnd = original.indexOf(endMarker, oldStart);
    const newStart = proposed.indexOf(startMarker);
    const newEnd = proposed.indexOf(endMarker, newStart);
    if (oldStart >= 0 && oldEnd > oldStart &&
        (newStart < 0 || newEnd <= newStart ||
         original.slice(oldStart, oldEnd) !== proposed.slice(newStart, newEnd))) {
      throw new Error('Repair rejected: the NOVA API authentication and rate-limit block is protected.');
    }
  }
}

export async function createRepairProposal({ filePath, content, explanation, expectedOriginal }) {
  if (typeof content !== 'string' || content.length > MAX_CONTENT)
    throw new Error('Repair content is missing or too large.');

  if (content.includes('\0'))
    throw new Error('Binary content is not permitted.');

  const { target, relative } = await targetFor(filePath);
  const original = await fs.readFile(target, 'utf8');
  if (expectedOriginal !== undefined && original !== expectedOriginal) {
    throw new Error('Source file changed during AI investigation. Please investigate again.');
  }
  validateProposalSafety(relative, original, content);

  const id = crypto.randomUUID();
  const proposal = {
    id,
    filePath: relative,
    explanation: cleanText(explanation),
    original,
    proposed: content,
    createdAt: Date.now(),
    status: 'awaiting_approval',
    backupPath: null
  };

  proposals.set(id, proposal);

  while (proposals.size > MAX_PROPOSALS) {
    const oldest = proposals.keys().next().value;
    proposals.delete(oldest);
  }

  return {
    id,
    filePath: relative,
    explanation: proposal.explanation,
    status: proposal.status,
    original,
    proposed: content,
    expiresAt: proposal.createdAt + EXPIRY
  };
}

export function listRepairProposals() {
  const now = Date.now();

  for (const [id, item] of proposals) {
    if (now - item.createdAt > EXPIRY &&
        item.status === 'awaiting_approval') {
      proposals.delete(id);
    }
  }

  return [...proposals.values()].map(item => ({
    id: item.id,
    filePath: item.filePath,
    explanation: item.explanation,
    status: item.status,
    createdAt: item.createdAt
  }));
}

export async function approveRepair(id) {
  if (!safeId(id)) throw new Error('Invalid proposal ID.');

  const item = proposals.get(id);
  if (!item || item.status !== 'awaiting_approval')
    throw new Error('Proposal not found or no longer awaiting approval.');

  if (Date.now() - item.createdAt > EXPIRY) {
    proposals.delete(id);
    throw new Error('Repair proposal expired.');
  }

  const { target } = await targetFor(item.filePath);
  const current = await fs.readFile(target, 'utf8');

  if (current !== item.original)
    throw new Error('File changed after proposal creation. Create a fresh proposal.');

  await fs.mkdir(BACKUPS, { recursive: true });

  const backupPath = path.join(BACKUPS, `${id}.backup`);
  await fs.writeFile(backupPath, item.original, {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'wx'
  });

  const temporary = target + '.' + id + '.sentinel.tmp';

  try {
    await fs.writeFile(temporary, item.proposed, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx'
    });

    const latest = await fs.readFile(target, 'utf8');
    if (latest !== item.original) {
      throw new Error('File changed while the repair was being prepared. No change was applied.');
    }

    await fs.rename(temporary, target);

    item.backupPath = backupPath;
    item.status = 'applied_pending_verification';

    return {
      id,
      filePath: item.filePath,
      status: item.status,
      backupCreated: true
    };
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function rollbackRepair(id) {
  if (!safeId(id)) throw new Error('Invalid proposal ID.');

  const item = proposals.get(id);

  if (!item || item.status !== 'applied_pending_verification' ||
      !item.backupPath) {
    throw new Error('No applied repair is available to roll back.');
  }

  const { target } = await targetFor(item.filePath);
  const current = await fs.readFile(target, 'utf8');
  if (current !== item.proposed) {
    throw new Error('File changed after the repair was applied. Refusing to overwrite newer changes; preserve the file and investigate manually.');
  }
  const backup = await fs.readFile(item.backupPath, 'utf8');
  const temporary = target + '.' + id + '.rollback.tmp';

  await fs.writeFile(temporary, backup, {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'wx'
  });

  try {
    const latest = await fs.readFile(target, 'utf8');
    if (latest !== item.proposed) {
      throw new Error('File changed while rollback was being prepared. No change was applied.');
    }
    await fs.rename(temporary, target);
    item.status = 'rolled_back';
    return { id, filePath: item.filePath, status: item.status };
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}


function runSafeCommand(command, args, timeout = 180000) {
  return new Promise(resolve => {
    const child = spawn(command, args, {
      cwd: PROJECT,
      shell: false,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let output = '';
    let finished = false;

    const collect = chunk => {
      output += chunk.toString();
      if (output.length > 12000) output = output.slice(-12000);
    };

    child.stdout.on('data', collect);
    child.stderr.on('data', collect);

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill('SIGTERM');
      resolve({ ok: false, output: 'Verification timed out.' });
    }, timeout);

    child.on('error', error => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ ok: false, output: cleanText(error.message) });
    });

    child.on('close', code => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        output: cleanText(output, 12000),
        exitCode: code
      });
    });
  });
}

export async function verifyRepair(id) {
  if (!safeId(id)) throw new Error('Invalid proposal ID.');

  const item = proposals.get(id);

  if (!item || item.status !== 'applied_pending_verification') {
    throw new Error('No repair is awaiting verification.');
  }

  const checks = [];

  if (item.filePath.endsWith('.js')) {
    checks.push({
      name: 'JavaScript syntax',
      result: await runSafeCommand(process.execPath, [
        '--check',
        path.resolve(PROJECT, item.filePath)
      ], 30000)
    });
  }

  checks.push({
    name: 'Production build',
    result: await runSafeCommand('npm', ['run', 'build'], 180000)
  });

  const failed = checks.find(check => !check.result.ok);

  if (failed) {
    const rollback = await rollbackRepair(id);

    item.verification = {
      passed: false,
      checks: checks.map(check => ({
        name: check.name,
        passed: check.result.ok,
        output: check.result.output
      })),
      rollback
    };

    return {
      status: 'rolled_back_verification_failed',
      checks: item.verification.checks,
      rollback
    };
  }

  item.status = 'verified';
  let learningWarning = '';
  try {
    await recordVerifiedRepair(item);
  } catch (error) {
    // A learning-store failure must not turn a successfully verified repair into an apparent failure.
    learningWarning = cleanText(error instanceof Error ? error.message : 'Learning record could not be saved.');
  }
  item.verification = {
    passed: true,
    checks: checks.map(check => ({
      name: check.name,
      passed: true,
      output: check.result.output
    })),
    ...(learningWarning ? { learningWarning } : {})
  };

  return {
    status: 'verified',
    checks: item.verification.checks
  };
}


export async function recordVerifiedRepair(item) {
  const file = path.join(DATA_DIR, 'sentinel-learning.json');
  await fs.mkdir(DATA_DIR, { recursive: true });

  let records = [];
  try {
    records = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!Array.isArray(records)) records = [];
  } catch {}

  records.push({
    filePath: item.filePath,
    explanation: cleanText(item.explanation),
    verifiedAt: Date.now(),
    verificationPassed: true
  });

  records = records.slice(-200);

  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, JSON.stringify(records, null, 2), {
      encoding: 'utf8',
      mode: 0o600
    });
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}


export async function getSentinelLearning(limit = 50) {
  const file = path.join(DATA_DIR, 'sentinel-learning.json');
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    return Array.isArray(data) ? data.slice(-Math.max(1, Math.min(100, Number(limit) || 50))).reverse() : [];
  } catch {
    return [];
  }
}
