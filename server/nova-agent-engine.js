/**
 * NOVA Agent Engine — bounded execution-plan lifecycle.
 *
 * Plans are proposals from the model, not permissions. Every tool is checked
 * against the live registered tool list and NOVA Core policy before execution.
 */
import { classifyNOVAAction } from './nova-core.js';

export const NOVA_AGENT_ENGINE_VERSION = '0.1.0';
export const NOVA_MAX_PLAN_STEPS = 8;
export const NOVA_MAX_STEP_RETRIES = 2;

const TERMINAL = new Set(['succeeded', 'failed', 'blocked']);
export const NOVA_MAX_TOOL_ARGUMENT_BYTES = 64 * 1024;
export const NOVA_MAX_TOOL_ARGUMENT_DEPTH = 12;
export const NOVA_MAX_TOOL_ARGUMENT_NODES = 2000;
const UNSAFE_ARGUMENT_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export function normalizeNOVAToolArguments(rawArgs) {
  let source = rawArgs;
  if (typeof rawArgs === 'string') {
    if (Buffer.byteLength(rawArgs, 'utf8') > NOVA_MAX_TOOL_ARGUMENT_BYTES) {
      return { valid: false, args: {}, reason: 'Tool arguments exceed the size limit' };
    }
    try { source = JSON.parse(rawArgs || '{}'); }
    catch { return { valid: false, args: {}, reason: 'Tool arguments are not valid JSON' }; }
  } else {
    try {
      const encoded = JSON.stringify(rawArgs);
      if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'utf8') > NOVA_MAX_TOOL_ARGUMENT_BYTES) {
        return { valid: false, args: {}, reason: 'Tool arguments exceed the size limit' };
      }
    } catch {
      return { valid: false, args: {}, reason: 'Tool arguments must be serializable data' };
    }
  }

  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return { valid: false, args: {}, reason: 'Tool arguments must be a JSON object' };
  }

  let nodes = 0;
  const ancestors = new WeakSet();
  function copy(value, depth) {
    nodes += 1;
    if (nodes > NOVA_MAX_TOOL_ARGUMENT_NODES) throw new Error('Tool arguments contain too many values');
    if (depth > NOVA_MAX_TOOL_ARGUMENT_DEPTH) throw new Error('Tool arguments are nested too deeply');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      if (value.length > 32768) throw new Error('Tool argument string exceeds the size limit');
      return value;
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error('Tool arguments contain a non-finite number');
      return value;
    }
    if (typeof value !== 'object') throw new Error('Tool arguments contain an unsupported value');
    if (ancestors.has(value)) throw new Error('Tool arguments contain a circular reference');
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        if (value.length > 500) throw new Error('Tool argument array exceeds the size limit');
        return value.map(item => copy(item, depth + 1));
      }
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new Error('Tool arguments must contain plain objects only');
      }
      const result = {};
      const entries = Object.entries(value);
      for (const [key, item] of entries) {
        if (UNSAFE_ARGUMENT_KEYS.has(key)) throw new Error('Tool arguments contain an unsafe property name');
        if (key.length > 256) throw new Error('Tool argument property name exceeds the size limit');
        result[key] = copy(item, depth + 1);
      }
      return result;
    } finally {
      ancestors.delete(value);
    }
  }

  try {
    return { valid: true, args: copy(source, 0), reason: '' };
  } catch (error) {
    return { valid: false, args: {}, reason: String(error.message || 'Invalid tool arguments').slice(0, 160) };
  }
}

export function createNOVAExecutionPlan({
  goal = '',
  proposedCalls = [],
  registeredToolNames = []
} = {}) {
  if (!Array.isArray(proposedCalls)) throw new TypeError('proposedCalls must be an array');
  if (!Array.isArray(registeredToolNames)) throw new TypeError('registeredToolNames must be an array');

  const registered = new Set(registeredToolNames.filter(x => typeof x === 'string'));
  const calls = proposedCalls.slice(0, NOVA_MAX_PLAN_STEPS);
  const seenIds = new Set();

  const steps = calls.map((call, index) => {
    const id = String(call?.id || `step-${index + 1}`).slice(0, 100);
    if (seenIds.has(id)) throw new Error('Plan step IDs must be unique');
    seenIds.add(id);

    const toolName = String(call?.function?.name || '').trim();
    const rawArgs = call?.function?.arguments;
    const normalized = normalizeNOVAToolArguments(
      rawArgs === undefined || rawArgs === null ? '{}' : rawArgs
    );
    const args = normalized.args;

    const registeredTool = registered.has(toolName);
    const policy = classifyNOVAAction(toolName);
    const blockedReason = !registeredTool
      ? 'Tool is not registered'
      : !normalized.valid
        ? normalized.reason
        : !policy.allowedWithoutApproval
          ? 'Tool requires explicit approval or has not been reviewed'
          : '';

    return {
      id,
      toolCallId: String(call?.id || id),
      description: toolName ? `Run ${toolName}` : 'Invalid tool proposal',
      toolName,
      args: normalized.valid ? args : {},
      tier: policy.tier,
      status: blockedReason ? 'blocked' : 'pending',
      attempts: 0,
      blockedReason
    };
  });

  return {
    version: NOVA_AGENT_ENGINE_VERSION,
    goal: String(goal).slice(0, 2000),
    status: steps.some(step => step.status === 'pending') ? 'planned' : 'blocked',
    truncated: proposedCalls.length > NOVA_MAX_PLAN_STEPS,
    steps
  };
}

export function transitionNOVAPlanStep(plan, stepId, nextStatus, detail = '') {
  if (!plan || !Array.isArray(plan.steps)) throw new TypeError('A valid plan is required');
  if (!['running', 'succeeded', 'failed', 'blocked'].includes(nextStatus)) {
    throw new Error('Unsupported plan step status');
  }

  const index = plan.steps.findIndex(step => step.id === stepId);
  if (index < 0) throw new Error('Plan step not found');

  const current = plan.steps[index];
  if (TERMINAL.has(current.status)) throw new Error('Terminal plan steps cannot transition');
  if (nextStatus === 'running' && current.status !== 'pending') {
    throw new Error('Only pending steps can start');
  }
  if (nextStatus !== 'running' && current.status !== 'running') {
    throw new Error('A step must be running before it can finish');
  }

  const steps = plan.steps.map((step, i) => i === index ? {
    ...step,
    status: nextStatus,
    attempts: nextStatus === 'running' ? step.attempts + 1 : step.attempts,
    detail: String(detail).slice(0, 300)
  } : step);

  const status = steps.every(step => TERMINAL.has(step.status))
    ? (steps.every(step => step.status === 'succeeded') ? 'completed'
      : steps.some(step => step.status === 'succeeded') ? 'partial' : 'blocked')
    : steps.some(step => step.status === 'running') ? 'executing' : 'planned';

  return { ...plan, steps, status };
}

export function canRetryNOVAPlanStep(step) {
  return Boolean(
    step &&
    step.status === 'failed' &&
    Number.isSafeInteger(step.attempts) &&
    step.attempts >= 1 &&
    step.attempts < NOVA_MAX_STEP_RETRIES
  );
}

/**
 * Re-queue a failed step when its bounded retry budget allows it.
 * This changes plan state only; the caller remains responsible for executing
 * the step again through the normal tool-policy and approval checks.
 */
export function retryNOVAPlanStep(plan, stepId) {
  if (!plan || !Array.isArray(plan.steps)) throw new TypeError('A valid plan is required');
  const index = plan.steps.findIndex(step => step.id === stepId);
  if (index < 0) throw new Error('Plan step not found');
  const current = plan.steps[index];
  if (!canRetryNOVAPlanStep(current)) {
    throw new Error('Plan step is not eligible for retry');
  }
  if (plan.steps.some((step, i) => i !== index && step.status === 'running')) {
    throw new Error('A plan cannot queue a retry while another step is running');
  }

  const steps = plan.steps.map((step, i) => i === index ? {
    ...step,
    status: 'pending',
    detail: 'Retry queued after a failed attempt'
  } : step);
  return { ...plan, steps, status: 'planned' };
}
