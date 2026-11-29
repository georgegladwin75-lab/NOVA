const PROVIDER_FAILURE = /provider|quota|rate.?limit|429|502|503|504|fetch|network|timeout|unavailable|model.*(?:not found|unavailable)|no ai provider/i;

export function classifyAgentFailure(error) {
  const message = String(error?.message || error || '').slice(0, 2000);
  return PROVIDER_FAILURE.test(message) ? 'provider_unavailable' : 'task_failed';
}
