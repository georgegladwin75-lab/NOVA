/**
 * NOVA claim verification — conservative, review-gated evidence assessment.
 * Machine-extracted claims stay unverified until a human review references
 * the exact candidate and a source already present in the request ledger.
 */
const MAX_CLAIM_CHARS = 500;
const MAX_RATIONALE_CHARS = 800;
const MAX_REVIEWER_CHARS = 100;
const MAX_ASSESSMENTS = 100;

function clean(value, limit) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, limit);
}

function normalizeClaim(value) {
  return clean(value, MAX_CLAIM_CHARS)
    .replace(/^UNVERIFIED CANDIDATE CLAIM \(machine-extracted; not fact-checked\):\s*/i, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function validHttpSource(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Only explicit human-reviewed assessments can change a candidate's status.
 * This function does not decide whether the reviewer is correct.
 */
export function assessNOVACandidateClaims(evidence = [], assessments = []) {
  const candidates = Array.isArray(evidence)
    ? evidence.filter(item => item?.kind === 'claim-candidate' &&
      typeof item.source === 'string' && validHttpSource(item.source) &&
      normalizeClaim(item.claim).length >= 20)
    : [];

  const groups = new Map();
  for (const item of candidates) {
    const key = normalizeClaim(item.claim);
    if (!groups.has(key)) groups.set(key, { claim: key, candidateSources: new Set(), reviews: [] });
    groups.get(key).candidateSources.add(item.source);
  }

  let acceptedReviewCount = 0;
  let rejectedReviewCount = 0;
  const boundedAssessments = Array.isArray(assessments)
    ? assessments.filter(review => {
        const claim = normalizeClaim(review?.claim);
        const source = clean(review?.source, 1000);
        return groups.has(claim) && validHttpSource(source) &&
          groups.get(claim).candidateSources.has(source);
      }).slice(0, MAX_ASSESSMENTS)
    : [];
  for (const review of boundedAssessments) {
    const claim = normalizeClaim(review?.claim);
    const source = clean(review?.source, 1000);
    const reviewer = clean(review?.reviewedBy, MAX_REVIEWER_CHARS);
    const reviewedAt = clean(review?.reviewedAt, 40);
    const rationale = clean(review?.rationale, MAX_RATIONALE_CHARS);
    const verdict = review?.verdict;

    if (!claim || !groups.has(claim) || !validHttpSource(source) ||
        !groups.get(claim).candidateSources.has(source) ||
        !reviewer || !Number.isFinite(Date.parse(reviewedAt)) ||
        !['supports', 'contradicts'].includes(verdict) || !rationale) {
      rejectedReviewCount++;
      continue;
    }

    groups.get(claim).reviews.push({ verdict, source, reviewedBy: reviewer, reviewedAt, rationale });
    acceptedReviewCount++;
  }

  const results = [...groups.values()].map(group => {
    const supports = group.reviews.filter(item => item.verdict === 'supports');
    const contradicts = group.reviews.filter(item => item.verdict === 'contradicts');
    let status = 'unverified';
    if (supports.length && contradicts.length) status = 'mixed-reviewed-evidence';
    else if (supports.length) status = 'supported-by-reviewed-evidence';
    else if (contradicts.length) status = 'contradicted-by-reviewed-evidence';

    return {
      claim: group.claim,
      status,
      candidateSourceCount: group.candidateSources.size,
      candidateSources: [...group.candidateSources],
      reviewedSupportCount: supports.length,
      reviewedContradictionCount: contradicts.length,
      reviews: group.reviews,
      warning: status === 'unverified'
        ? 'No valid human-reviewed assessment is attached; this claim is not verified.'
        : 'This status summarizes human-reviewed evidence records; it is not a guarantee of truth.'
    };
  });

  return {
    results,
    acceptedReviewCount,
    rejectedReviewCount,
    policy: 'No automatic verification from model output, source count, hostname count, or repeated wording.'
  };
}
