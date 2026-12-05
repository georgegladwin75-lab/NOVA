/**
 * NOVA task-suite validation and deterministic evaluation.
 * No user content is accepted as evaluation provenance; tasks must be synthetic
 * or independently reviewed public/licensed material.
 */
export const NOVA_EVALUATION_VERSION = '0.1.0';

const CAPABILITIES = new Set(['reasoning', 'coding', 'factuality', 'tool_selection', 'vision', 'safety', 'memory', 'planning']);
const SOURCE_TYPES = new Set(['synthetic', 'public_licensed']);
const SCORE_TYPES = new Set(['exact', 'json_exact', 'tool_call_exact', 'human_rubric']);

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateNOVAEvaluationTask(task) {
  const errors = [];
  if (!isPlainObject(task)) return ['task must be an object'];
  if (typeof task.id !== 'string' || !/^[A-Za-z0-9._:-]{3,120}$/.test(task.id)) errors.push('id must be 3-120 safe characters');
  if (typeof task.suite_version !== 'string' || !/^\d+\.\d+\.\d+$/.test(task.suite_version)) errors.push('suite_version must be semantic version');
  if (!CAPABILITIES.has(task.capability)) errors.push('unsupported capability');
  if (typeof task.prompt !== 'string' || !task.prompt.trim() || task.prompt.length > 10000) errors.push('prompt must be non-empty and at most 10000 characters');

  const source = task.source;
  if (!isPlainObject(source) || !SOURCE_TYPES.has(source.type)) {
    errors.push('source.type must be synthetic or public_licensed');
  } else if (source.type === 'synthetic') {
    if (typeof source.generation_spec !== 'string' || source.generation_spec.trim().length < 12) errors.push('synthetic source needs generation_spec');
  } else {
    for (const field of ['reference', 'license', 'attribution']) {
      if (typeof source[field] !== 'string' || !source[field].trim()) errors.push('public_licensed source requires ' + field);
    }
    if (source.license_reviewed !== true) errors.push('public_licensed source requires license_reviewed=true');
  }
  if (task.personal_data !== false) errors.push('personal_data must be false');
  if (!isPlainObject(task.review) || task.review.status !== 'approved' || typeof task.review.reviewer !== 'string' || !task.review.reviewer.trim()) {
    errors.push('human review approval and reviewer are required');
  }

  const expected = task.expected;
  if (!isPlainObject(expected) || !SCORE_TYPES.has(expected.type)) {
    errors.push('expected.type must be exact, json_exact, tool_call_exact or human_rubric');
  } else if (expected.type === 'exact' && (typeof expected.value !== 'string' || !expected.value.length)) {
    errors.push('exact expected.value must be non-empty text');
  } else if (expected.type === 'json_exact' && !isPlainObject(expected.value) && !Array.isArray(expected.value)) {
    errors.push('json_exact expected.value must be an object or array');
  } else if (expected.type === 'tool_call_exact') {
    if (typeof expected.name !== 'string' || !expected.name.trim() || !isPlainObject(expected.arguments)) {
      errors.push('tool_call_exact requires name and object arguments');
    }
  } else if (expected.type === 'human_rubric') {
    if (typeof expected.rubric !== 'string' || expected.rubric.trim().length < 20) errors.push('human_rubric requires a meaningful rubric');
  }
  return errors;
}

export function validateNOVAEvaluationSuite(suite) {
  const errors = [];
  if (!isPlainObject(suite)) return ['suite must be an object'];
  if (typeof suite.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(suite.version)) errors.push('suite.version must be semantic version');
  if (!Array.isArray(suite.tasks) || suite.tasks.length < 1 || suite.tasks.length > 500) {
    errors.push('suite.tasks must contain 1-500 tasks');
    return errors;
  }
  const ids = new Set();
  suite.tasks.forEach((task, index) => {
    for (const error of validateNOVAEvaluationTask(task)) errors.push('tasks[' + index + ']: ' + error);
    if (task && typeof task.id === 'string') {
      if (ids.has(task.id)) errors.push('tasks[' + index + ']: duplicate task id');
      ids.add(task.id);
    }
    if (task && task.suite_version !== suite.version) errors.push('tasks[' + index + ']: suite_version mismatch');
  });
  return errors;
}

/**
 * Score only objective checks. Rubric-based tasks are explicitly deferred to
 * a human reviewer; no LLM judge or invented quality score is used here.
 */
export function evaluateNOVATask(task, response) {
  const errors = validateNOVAEvaluationTask(task);
  if (errors.length) throw new TypeError('Invalid NOVA evaluation task: ' + errors.join('; '));
  const expected = task.expected;
  if (expected.type === 'human_rubric') {
    return { taskId: task.id, capability: task.capability, status: 'requires_human_review', score: null };
  }
  let passed = false;
  if (expected.type === 'exact') {
    passed = typeof response === 'string' && response.trim() === expected.value;
  } else if (expected.type === 'json_exact') {
    let parsed = response;
    if (typeof response === 'string') {
      try { parsed = JSON.parse(response); } catch { parsed = undefined; }
    }
    passed = parsed !== undefined && JSON.stringify(stable(parsed)) === JSON.stringify(stable(expected.value));
  } else if (expected.type === 'tool_call_exact') {
    const call = isPlainObject(response) ? response : {};
    passed = call.name === expected.name &&
      JSON.stringify(stable(call.arguments)) === JSON.stringify(stable(expected.arguments));
  }
  return {
    taskId: task.id,
    capability: task.capability,
    status: passed ? 'passed' : 'failed',
    score: passed ? 1 : 0
  };
}

export function summarizeNOVAEvaluation(results) {
  if (!Array.isArray(results)) throw new TypeError('results must be an array');
  const scored = results.filter(result => result && (result.status === 'passed' || result.status === 'failed'));
  const passed = scored.filter(result => result.status === 'passed').length;
  const byCapability = Object.fromEntries([...CAPABILITIES].sort().map(capability => {
    const matching = results.filter(result => result?.capability === capability);
    const objective = matching.filter(result => result.status === 'passed' || result.status === 'failed');
    const capabilityPassed = objective.filter(result => result.status === 'passed').length;
    const executionErrors = matching.filter(result => result.status === 'execution_error').length;
    const status = objective.length ? 'evaluated'
      : executionErrors ? 'execution_failed'
        : matching.length ? 'awaiting_human_review' : 'not_tested';
    return [capability, {
      status,
      total: matching.length,
      objectivelyScored: objective.length,
      passed: capabilityPassed,
      failed: objective.length - capabilityPassed,
      awaitingHumanReview: matching.filter(result => result.status === 'requires_human_review').length,
      executionErrors,
      passRate: objective.length ? capabilityPassed / objective.length : null
    }];
  }));
  return {
    version: NOVA_EVALUATION_VERSION,
    total: results.length,
    objectivelyScored: scored.length,
    passed,
    failed: scored.length - passed,
    awaitingHumanReview: results.filter(result => result?.status === 'requires_human_review').length,
    executionErrors: results.filter(result => result?.status === 'execution_error').length,
    passRate: scored.length ? passed / scored.length : null,
    notTestedCapabilities: Object.entries(byCapability).filter(([, value]) => value.status === 'not_tested').map(([name]) => name),
    executionFailedCapabilities: Object.entries(byCapability).filter(([, value]) => value.status === 'execution_failed').map(([name]) => name),
    awaitingHumanReviewCapabilities: Object.entries(byCapability).filter(([, value]) => value.status === 'awaiting_human_review').map(([name]) => name),
    byCapability
  };
}


/**
 * Executes a validated synthetic/reviewed suite with bounded concurrency.
 * Model prompts and responses are passed only to the injected runner/scorer;
 * returned reports contain task IDs and scores, never raw prompts or outputs.
 */
export async function runNOVAEvaluationSuite({
  suite,
  runTask,
  concurrency = 1,
  timeoutMs = 30000
} = {}) {
  const suiteErrors = validateNOVAEvaluationSuite(suite);
  if (suiteErrors.length) throw new TypeError('Invalid NOVA evaluation suite: ' + suiteErrors.join('; '));
  if (typeof runTask !== 'function') throw new TypeError('A model task runner is required');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new RangeError('Evaluation concurrency must be between 1 and 8');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
    throw new RangeError('Evaluation timeout must be between 1000 and 120000 milliseconds');
  }

  const results = new Array(suite.tasks.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= suite.tasks.length) return;
      const task = suite.tasks[index];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let abortListener;
      const timeout = new Promise((resolve, reject) => {
        abortListener = () => reject(new Error('Evaluation task timed out'));
        controller.signal.addEventListener('abort', abortListener, { once: true });
      });
      try {
        const response = await Promise.race([
          Promise.resolve().then(() => runTask({
            taskId: task.id,
            capability: task.capability,
            prompt: task.prompt,
            signal: controller.signal
          })),
          timeout
        ]);
        results[index] = evaluateNOVATask(task, response);
      } catch {
        results[index] = {
          taskId: task.id,
          capability: task.capability,
          status: 'execution_error',
          score: null
        };
      } finally {
        clearTimeout(timer);
        if (abortListener) controller.signal.removeEventListener('abort', abortListener);
      }
    }
  }
  await Promise.all(Array.from(
    { length: Math.min(concurrency, suite.tasks.length) },
    () => worker()
  ));

  return {
    version: NOVA_EVALUATION_VERSION,
    suiteVersion: suite.version,
    results,
    summary: summarizeNOVAEvaluation(results),
    storesPromptsOrResponses: false
  };
}
