/**
 * Deterministic completion checks for the on-device agent.
 * A fluent final sentence is not proof that a task was completed.
 */
export type LocalToolOutcome = {
  name: string
  ok: boolean
  detail?: string
}

export function isLocalToolFailure(output: string): boolean {
  const value = String(output || '').trim()
  if (!value) return true
  return /^(?:Tool failed:|Unknown tool:|Could not\b|I could not\b|I couldn't\b|No attachment is available\b|No files are attached\b|The user has not attached\b|This attachment\b.*(?:limit|invalid|unavailable)|That text was not found\b|That webpage address is not valid\b|Only normal HTTP or HTTPS\b|Unsupported phone action\b|A (?:draft|chart|QR generation) needs\b|A chart is limited to\b|A spreadsheet is limited to\b|Chart values must\b|Invalid (?:start|end|character|page|file|URL)|Start offset \d+ is beyond|beyond the available text length\b|The attachment data\b.*(?:missing|incomplete|damaged|could not)|The attached file\b.*(?:incomplete|damaged)|NOVA could not\b|NOVA cannot\b|This (?:file|format|operation|WebView)\b.*(?:not supported|cannot|could not)|The (?:document|spreadsheet|presentation|file)\b.*(?:no readable|could not|not supported)|That file\b.*(?:not supported|has no readable)|The (?:image|PDF|document)\b.*(?:could not|not valid|not supported))/i.test(value) ||
    /not supported on the phone yet/i.test(value) ||
    /^Groq is temporarily (?:at its token limit|rate-limiting)/i.test(value) ||
    /(?:HTTP\s*)(?:408|425|429|500|502|503|504)\b|\b(?:fetch failed|network request failed|network error|temporarily unavailable|timed out|timeout)\b/i.test(value)
}

export function assessLocalTaskCompletion(input: {
  reply: string
  toolOutcomes?: LocalToolOutcome[]
  reachedToolRoundLimit?: boolean
}): { status: 'completed' | 'incomplete'; reasons: string[] } {
  const reasons: string[] = []
  if (!String(input.reply || '').trim()) reasons.push('NOVA did not produce a final response.')
  if (input.reachedToolRoundLimit) reasons.push('The tool-round limit was reached before a final verification turn.')
  const failed = (input.toolOutcomes || []).filter(item => !item.ok)
  if (failed.length) {
    reasons.push(...failed.slice(0, 4).map(item => `${item.name || 'A tool'} did not complete successfully${item.detail ? `: ${item.detail.slice(0, 160)}` : '.'}`))
  }
  return { status: reasons.length ? 'incomplete' : 'completed', reasons }
}
