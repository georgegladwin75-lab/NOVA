/**
 * Conservative retry policy for transient failures in read-only local tools.
 * Side-effectful tools are intentionally excluded: a retry could duplicate work.
 */
const RETRYABLE_READ_ONLY_TOOLS = new Set(['web_search', 'fetch_url', 'get_weather'])

export function shouldRetryLocalTool(
  name: string,
  output: string,
  attempt: number,
): boolean {
  if (attempt >= 1 || !RETRYABLE_READ_ONLY_TOOLS.has(name)) return false
  const value = String(output || '').trim()
  if (!value) return false
  return /(?:HTTP\s*)(?:408|425|429|500|502|503|504)\b|\b(?:fetch failed|network request failed|network error|temporarily unavailable|timed out|timeout)\b/i.test(value)
}

export function retryProgressMessage(name: string): string {
  return `Temporary network failure in ${name.replace(/_/g, ' ')}. Retrying once; completed steps will not be repeated.`
}
