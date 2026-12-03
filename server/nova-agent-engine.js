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
    let args = {};
    if (typeof rawArgs === 'string') {
      try { args = JSON.parse(rawArgs || '{}'); }
      catch { args = null; }
    } else if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
      args = rawArgs;
    }

    const registeredTool = registered.has(toolName);
    const policy = classifyNOVAAction(toolName);
    const validArgs = Boolean(args && typeof args === 'object' && !Array.isArray(args));
    const blockedReason = !registeredTool
      ? 'Tool is not registered'
      : !validArgs
        ? 'Tool arguments are not valid JSON object data'
        : !policy.allowedWithoutApproval
          ? 'Tool requires explicit approval or has not been reviewed'
          : '';

    return {
      id,
      toolCallId: String(call?.id || id),
      description: toolName ? `Run ${toolName}` : 'Invalid tool proposal',
      toolName,
      args: validArgs ? args : {},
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
  return Boolean(step && step.status === 'failed' && step.attempts < NOVA_MAX_STEP_RETRIES);
}
