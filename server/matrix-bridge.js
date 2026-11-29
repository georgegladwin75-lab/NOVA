import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './paths.js';
import { auditLog } from './jarvis/audit-log.js';

const MAX_COMMAND_CHARS = 2000;
const MAX_REPLY_CHARS = 9000;
const TASK_POLL_MS = 1000;
const TASK_TIMEOUT_MS = 120000;

export function parseCsvSet(value) {
  return new Set(String(value || '').split(',').map(item => item.trim()).filter(Boolean));
}

export function parseMatrixCommand({
  roomId,
  sender,
  body,
  botUserId,
  allowedRooms,
  allowedSenders,
  prefix = '!nova'
}) {
  if (!roomId || !allowedRooms?.has(roomId)) return { accepted: false, reason: 'room_not_allowed' };
  if (!sender || sender === botUserId || !allowedSenders?.has(sender)) return { accepted: false, reason: 'sender_not_allowed' };
  if (typeof body !== 'string' || body.length > MAX_COMMAND_CHARS) return { accepted: false, reason: 'invalid_message' };
  if (!body.startsWith(prefix) || (body.length > prefix.length && !/\s/.test(body[prefix.length]))) {
    return { accepted: false, reason: 'not_a_command' };
  }
  const command = body.slice(prefix.length).trim();
  if (!command) return { accepted: false, reason: 'empty_command' };
  return { accepted: true, command };
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function requestNOVA(apiBase, token, messages, onTaskStarted) {
  const headers = { 'content-type': 'application/json', 'x-nova-token': token };
  const start = await fetch(new URL('/api/agent', apiBase), {
    method: 'POST',
    headers,
    body: JSON.stringify({ messages, memories: [], attachmentIds: [], source: 'matrix' })
  });
  const startData = await start.json().catch(() => ({}));
  if (!start.ok || !startData.taskId) {
    throw new Error(String(startData.error || 'NOVA could not start the task.'));
  }

  onTaskStarted(startData.taskId);
  const deadline = Date.now() + TASK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const response = await fetch(new URL(`/api/agent/tasks/${encodeURIComponent(startData.taskId)}`, apiBase), { headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(data.error || 'Could not read NOVA task status.'));
    if (data.status === 'completed') return data.result || {};
    if (data.status === 'failed') throw new Error(String(data.error || 'NOVA task failed.'));
    if (data.status === 'cancelled') throw new Error('NOVA task was cancelled.');
    await delay(TASK_POLL_MS);
  }
  throw new Error('NOVA task timed out after two minutes.');
}

async function cancelNOVA(apiBase, token, taskId) {
  const response = await fetch(new URL(`/api/agent/tasks/${encodeURIComponent(taskId)}/cancel`, apiBase), {
    method: 'POST',
    headers: { 'x-nova-token': token }
  });
  return response.ok;
}

function formatResult(result) {
  let reply = typeof result?.reply === 'string' ? result.reply : 'NOVA finished, but did not return a text reply.';
  if (Array.isArray(result?.files) && result.files.length) {
    const links = result.files.slice(0, 5).map(file => {
      const name = String(file.name || 'Generated file').slice(0, 100);
      const url = typeof file.url === 'string' ? file.url : '';
      return url ? `• ${name}: ${url}` : `• ${name}`;
    });
    reply += '\n\nFiles:\n' + links.join('\n');
  }
  return reply.slice(0, MAX_REPLY_CHARS);
}

export function assertMatrixE2EESupported(env = process.env) {
  if (env.MATRIX_E2EE_ENABLED === 'true') {
    throw new Error('Matrix E2EE cannot be enabled safely yet: this bridge does not support bot cross-signing and device verification. Keep MATRIX_E2EE_ENABLED=false until a verified implementation is available.');
  }
}

export async function startMatrixBridge(env = process.env) {
  if (env.MATRIX_ENABLED !== 'true') return null;
  assertMatrixE2EESupported(env);

  const homeserver = String(env.MATRIX_HOMESERVER_URL || '').trim();
  const accessToken = String(env.MATRIX_ACCESS_TOKEN || '').trim();
  const novaToken = String(env.NOVA_TOKEN || '').trim();
  const allowedRooms = parseCsvSet(env.MATRIX_ALLOWED_ROOMS);
  const allowedSenders = parseCsvSet(env.MATRIX_ALLOWED_SENDERS);
  const prefix = String(env.MATRIX_COMMAND_PREFIX || '!nova').trim();

  if (!homeserver || !accessToken || !novaToken || !allowedRooms.size || !allowedSenders.size) {
    throw new Error('Matrix bridge requires MATRIX_HOMESERVER_URL, MATRIX_ACCESS_TOKEN, NOVA_TOKEN, MATRIX_ALLOWED_ROOMS and MATRIX_ALLOWED_SENDERS.');
  }
  const homeserverUrl = new URL(homeserver);
  if (homeserverUrl.protocol !== 'https:' && !['localhost', '127.0.0.1', '::1', '[::1]'].includes(homeserverUrl.hostname)) {
    throw new Error('Matrix homeserver must use HTTPS unless it is localhost.');
  }
  if (!prefix || prefix.length > 32) throw new Error('MATRIX_COMMAND_PREFIX must be 1–32 characters.');

  const { MatrixClient, SimpleFsStorageProvider, RustSdkCryptoStorageProvider } = await import('matrix-bot-sdk');
  const storageDir = path.resolve(env.MATRIX_STORAGE_DIR || path.join(DATA_DIR, 'matrix'));
  await fs.mkdir(storageDir, { recursive: true });
  const syncStore = new SimpleFsStorageProvider(path.join(storageDir, 'sync-store.json'));
  const cryptoStore = env.MATRIX_E2EE_ENABLED === 'true'
    ? new RustSdkCryptoStorageProvider(path.join(storageDir, 'crypto-store'))
    : undefined;
  const client = new MatrixClient(homeserverUrl.toString(), accessToken, syncStore, cryptoStore);
  const botUserId = await client.getUserId();
  const apiBase = new URL(env.MATRIX_NOVA_API_URL || `http://127.0.0.1:${env.PORT || 3001}`);
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(apiBase.hostname)) {
    throw new Error('MATRIX_NOVA_API_URL must point to loopback. The Matrix bridge calls the local NOVA server and never sends the NOVA master token to a remote host.');
  }
  const histories = new Map();
  const activeTasks = new Map();
  const lastCommandAt = new Map();
  const seenEventIds = new Set();
  const bridgeStartedAt = Date.now();

  client.on('room.message', async (roomId, event) => {
    if (event?.content?.msgtype !== 'm.text') return;
    const eventTime = Number(event?.origin_server_ts || 0);
    if (eventTime && eventTime < bridgeStartedAt - 10000) return;
    const eventId = String(event?.event_id || '');
    if (eventId && seenEventIds.has(eventId)) return;
    const body = event?.content?.body;
    const sender = event?.sender;
    const parsed = parseMatrixCommand({ roomId, sender, body, botUserId, allowedRooms, allowedSenders, prefix });
    if (!parsed.accepted) return;
    if (eventId) {
      seenEventIds.add(eventId);
      if (seenEventIds.size > 5000) seenEventIds.delete(seenEventIds.values().next().value);
    }

    const key = `${roomId}|${sender}`;
    if (parsed.command.toLowerCase() === 'stop') {
      const taskId = activeTasks.get(key);
      if (!taskId) {
        await client.replyNotice(roomId, event, 'There is no active NOVA task to stop.');
        return;
      }
      const stopped = await cancelNOVA(apiBase, novaToken, taskId).catch(() => false);
      await client.replyNotice(roomId, event, stopped ? 'NOVA task cancellation requested.' : 'NOVA could not cancel that task.');
      return;
    }

    const last = lastCommandAt.get(key) || 0;
    if (Date.now() - last < 5000) {
      await client.replyNotice(roomId, event, 'Please wait a few seconds before sending another NOVA command.');
      return;
    }
    if (activeTasks.has(key)) {
      await client.replyNotice(roomId, event, 'NOVA is already working on your previous request. Send !nova stop to cancel it.');
      return;
    }
    lastCommandAt.set(key, Date.now());

    const history = histories.get(key) || [];
    history.push({ role: 'user', content: parsed.command });
    const messages = history.slice(-8);
    let currentTaskId = null;

    try {
      await client.replyNotice(roomId, event, 'NOVA is working on your request…');
      const result = await requestNOVA(apiBase, novaToken, messages, taskId => {
        currentTaskId = taskId;
        activeTasks.set(key, taskId);
      });
      const reply = formatResult(result);
      history.push({ role: 'assistant', content: reply });
      histories.set(key, history.slice(-10));
      await client.replyNotice(roomId, event, reply);
      await auditLog('MATRIX_COMMAND_COMPLETED', 'Authorized Matrix command completed', { roomId, sender });
    } catch (error) {
      await client.replyNotice(roomId, event, `NOVA could not complete that request: ${String(error?.message || 'Unknown error').slice(0, 300)}`);
      await auditLog('MATRIX_COMMAND_FAILED', 'Authorized Matrix command failed', { roomId, sender });
    } finally {
      if (activeTasks.get(key) === currentTaskId) activeTasks.delete(key);
    }
  });

  client.on('room.failed_decryption', (roomId) => {
    auditLog('MATRIX_DECRYPTION_FAILED', 'Matrix room event could not be decrypted', { roomId });
  });

  await client.start();
  for (const roomId of allowedRooms) {
    try {
      await client.joinRoom(roomId);
    } catch (error) {
      console.warn(`[NOVA Matrix] Could not join allowlisted room ${roomId}:`, error.message);
    }
  }

  console.log(`[NOVA Matrix] Connected as ${botUserId}; E2EE ${cryptoStore ? 'enabled (experimental; cross-signing not configured)' : 'disabled'}; ${allowedRooms.size} allowed room(s).`);
  return () => client.stop();
}
