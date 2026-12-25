import crypto from 'node:crypto';

export function createNOVAAgentTaskAdmission({
  tasks,
  idempotencyStore,
  cleanTasks = () => {},
  persistTasks,
  maxTasks = 50,
  createId = () => crypto.randomUUID(),
  now = () => Date.now(),
  createTask = ({ id, createdAt }) => ({
    id, status: 'queued',
    progress: [{ stage: 'queued', message: 'Your task is waiting to start.', time: createdAt }],
    result: null, error: null, partial: '', controller: new AbortController(),
    createdAt, updatedAt: createdAt
  })
} = {}) {
  if (!(tasks instanceof Map) || !idempotencyStore ||
      typeof idempotencyStore.reserve !== 'function' ||
      typeof idempotencyStore.release !== 'function' ||
      typeof persistTasks !== 'function' || !Number.isInteger(maxTasks) || maxTasks < 1 ||
      typeof createId !== 'function' || typeof now !== 'function' || typeof createTask !== 'function') {
    throw new TypeError('Valid task admission dependencies are required.');
  }

  return async function admitNOVAAgentTask({ req, messages, safeMemories = [] }) {
    cleanTasks();
    const idempotencyKey = req.get('Idempotency-Key');
    const fingerprint = idempotencyKey === undefined
      ? null
      : fingerprintNOVARequest({ messages, memories: safeMemories });
    const scope = `${req.auth?.kind || 'unknown'}:${req.auth?.id || 'unknown'}`;
    let reservation = null;

    if (idempotencyKey !== undefined) {
      if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
        return { statusCode: 400, body: { error: 'Invalid Idempotency-Key header.' } };
      }
      const key = idempotencyKey.trim();
      reservation = idempotencyStore.reserve({
        key, scope, fingerprint, taskId: createId()
      });
      if (reservation.status === 'invalid') {
        return { statusCode: 400, body: { error: 'Idempotency-Key must be 8–128 safe characters.' } };
      }
      if (reservation.status === 'capacity') {
        return { statusCode: 503, body: { error: 'NOVA is temporarily at its idempotency request limit. Retry shortly.' } };
      }
      if (reservation.status === 'conflict') {
        return { statusCode: 409, body: { error: 'This Idempotency-Key was already used for a different task request.' } };
      }
      if (reservation.status === 'replay') {
        const existingTask = tasks.get(reservation.taskId);
        if (existingTask) {
          return { replay: true, task: existingTask };
        }
        idempotencyStore.release({ key, scope, fingerprint, taskId: reservation.taskId });
        reservation = idempotencyStore.reserve({ key, scope, fingerprint, taskId: createId() });
        if (reservation.status !== 'created') {
          return { statusCode: 503, body: { error: 'NOVA could not safely reserve this task request. Please retry.' } };
        }
      }
    }

    if (tasks.size >= maxTasks) {
      if (reservation?.status === 'created') {
        idempotencyStore.release({
          key: idempotencyKey.trim(), scope, fingerprint, taskId: reservation.taskId
        });
      }
      return { statusCode: 503, body: { error: 'NOVA is handling too many tasks. Please try again shortly.' } };
    }

    const id = reservation?.taskId || createId();
    const createdAt = now();
    const task = createTask({ id, createdAt });
    if (!task || task.id !== id) throw new Error('Task factory returned an invalid task.');
    tasks.set(id, task);
    try {
      await persistTasks(tasks.values());
    } catch (error) {
      tasks.delete(id);
      if (reservation?.status === 'created') {
        idempotencyStore.release({
          key: idempotencyKey.trim(), scope, fingerprint, taskId: id
        });
      }
      return { statusCode: 503, body: { error: 'NOVA could not safely save task state. Please try again.' }, cause: error };
    }
    return { task };
  };
}

import { fingerprintNOVARequest } from './nova-idempotency.js';
