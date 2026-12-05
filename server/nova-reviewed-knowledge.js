/**
 * NOVA reviewed-knowledge journal.
 * Stores only explicit master-reviewed claim assessments, never chat transcripts.
 * Append-only events make corrections/revocations auditable. This is local server
 * storage, not encrypted cloud sync and not model-training data.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { readNOVAJsonFile, writeNOVAJsonFile, serializeNOVAFileWrite } from './nova-journal-store.js';
import { DATA_DIR } from './paths.js';

const STORE_PATH = path.resolve(process.env.NOVA_REVIEW_STORE_PATH || path.join(DATA_DIR, 'nova-reviewed-knowledge.json'));
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_EVENTS = 5000;
const MAX_CLAIM = 500;
const MAX_RATIONALE = 800;
const MAX_REVIEWER = 100;

function validSource(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !!url.hostname;
  } catch { return false; }
}

function clean(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

function normalizeClaim(value) {
  return clean(value, MAX_CLAIM)
    .replace(/^UNVERIFIED CANDIDATE CLAIM \(machine-extracted; not fact-checked\):\s*/i, '')
    .replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').toLowerCase();
}

function validReview(review) {
  return hasExactKeys(review, ['reviewId', 'claim', 'source', 'verdict', 'rationale', 'reviewedBy', 'reviewedAt']) && /^[0-9a-f-]{36}$/i.test(review.reviewId || '') &&
    typeof review.claim === 'string' && review.claim.length >= 20 && review.claim.length <= MAX_CLAIM &&
    typeof review.source === 'string' && review.source.length >= 1 && review.source.length <= 1000 && validSource(review.source) &&
    ['supports', 'contradicts'].includes(review.verdict) &&
    typeof review.rationale === 'string' && review.rationale.length >= 15 && review.rationale.length <= MAX_RATIONALE &&
    typeof review.reviewedBy === 'string' && review.reviewedBy.length > 0 && review.reviewedBy.length <= MAX_REVIEWER &&
    Number.isFinite(Date.parse(review.reviewedAt));
}

function validStoredEvent(event) {
  if (event?.type === 'review') {
    return validReview(event.review) && Number.isFinite(Date.parse(event.recordedAt));
  }
  if (event?.type === 'revoke') {
    return /^[0-9a-f-]{36}$/i.test(event.reviewId || '') &&
      typeof event.revokedBy === 'string' && event.revokedBy.length > 0 && event.revokedBy.length <= MAX_REVIEWER &&
      Number.isFinite(Date.parse(event.revokedAt));
  }
  if (event?.type === 'supersede') {
    return /^[0-9a-f-]{36}$/i.test(event.reviewId || '') &&
      /^[0-9a-f-]{36}$/i.test(event.replacementReviewId || '') &&
      event.reviewId !== event.replacementReviewId &&
      typeof event.supersededBy === 'string' && event.supersededBy.length > 0 && event.supersededBy.length <= MAX_REVIEWER &&
      Number.isFinite(Date.parse(event.supersededAt));
  }
  return false;
}


function hasExactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length &&
    expected.every(key => Object.hasOwn(value, key));
}

function validJournal(parsed) {
  if (!hasExactKeys(parsed, ['version', 'events']) ||
      parsed.version !== 1 || !Array.isArray(parsed.events) ||
      parsed.events.length > MAX_EVENTS) return false;

  const reviews = new Map();
  const active = new Set();
  for (const event of parsed.events) {
    if (event?.type === 'review') {
      if (!hasExactKeys(event, ['type', 'recordedAt', 'review']) ||
          !validStoredEvent(event) || reviews.has(event.review.reviewId)) return false;
      reviews.set(event.review.reviewId, event.review);
      active.add(event.review.reviewId);
      continue;
    }
    if (event?.type === 'revoke') {
      if (!hasExactKeys(event, ['type', 'reviewId', 'revokedBy', 'revokedAt']) ||
          !validStoredEvent(event) || !active.has(event.reviewId)) return false;
      active.delete(event.reviewId);
      continue;
    }
    if (event?.type === 'supersede') {
      if (!hasExactKeys(event, ['type', 'reviewId', 'replacementReviewId', 'supersededBy', 'supersededAt']) ||
          !validStoredEvent(event) || !active.has(event.reviewId) ||
          !active.has(event.replacementReviewId)) return false;
      active.delete(event.reviewId);
      continue;
    }
    return false;
  }
  return true;
}

async function readJournal() {
  return readNOVAJsonFile(STORE_PATH, {
    maxBytes: MAX_BYTES,
    emptyValue: () => ({ version: 1, events: [] }),
    validate: validJournal
  });
}

async function writeJournal(journal) {
  if (journal.events.length > MAX_EVENTS) {
    const error = new Error('review_store_limit_reached');
    error.status = 507;
    throw error;
  }
  try {
    await writeNOVAJsonFile(STORE_PATH, journal, MAX_BYTES);
  } catch (error) {
    if (error.message === 'journal_size_limit_exceeded') {
      error.message = 'review_store_limit_reached';
      error.status = 507;
    }
    throw error;
  }
}

function activeFrom(events) {
  const active = new Map();
  for (const event of events) {
    if (event.type === 'review') active.set(event.review.reviewId, event.review);
    if (event.type === 'revoke' || event.type === 'supersede') active.delete(event.reviewId);
  }
  return [...active.values()];
}

function buildReview(input) {
  const review = {
    reviewId: crypto.randomUUID(),
    claim: normalizeClaim(input?.claim),
    source: clean(input?.source, 1000),
    verdict: input?.verdict,
    rationale: clean(input?.rationale, MAX_RATIONALE),
    reviewedBy: clean(input?.reviewedBy, MAX_REVIEWER),
    reviewedAt: clean(input?.reviewedAt, 40)
  };
  if (!validReview(review)) {
    const error = new Error('invalid_review_record');
    error.status = 400;
    throw error;
  }
  return review;
}

export async function appendNOVAReviewedKnowledge(input) {
  const review = buildReview(input);
  return serializeNOVAFileWrite(STORE_PATH, async () => {
    const journal = await readJournal();
    journal.events.push({ type: 'review', recordedAt: new Date().toISOString(), review });
    await writeJournal(journal);
    return { ...review };
  });
}

/**
 * Append a replacement assessment and a supersede event atomically.
 * The original record remains in the journal and is excluded from active reuse.
 */
export async function correctNOVAReviewedKnowledge(reviewId, input) {
  const id = clean(reviewId, 80);
  const by = clean(input?.reviewedBy, MAX_REVIEWER);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !by) {
    const error = new Error('invalid_correction');
    error.status = 400;
    throw error;
  }
  return serializeNOVAFileWrite(STORE_PATH, async () => {
    const journal = await readJournal();
    const original = activeFrom(journal.events).find(item => item.reviewId === id);
    if (!original) {
      const error = new Error('review_not_found');
      error.status = 404;
      throw error;
    }
    const replacement = buildReview({
      claim: original.claim,
      source: original.source,
      verdict: input?.verdict,
      rationale: input?.rationale,
      reviewedBy: by,
      reviewedAt: input?.reviewedAt
    });
    const now = new Date().toISOString();
    journal.events.push(
      { type: 'review', recordedAt: now, review: replacement },
      { type: 'supersede', reviewId: id, replacementReviewId: replacement.reviewId,
        supersededBy: by, supersededAt: now }
    );
    await writeJournal(journal);
    return { ...replacement, supersedes: id };
  });
}

export async function revokeNOVAReviewedKnowledge(reviewId, actor) {
  const id = clean(reviewId, 80);
  const by = clean(actor, MAX_REVIEWER);
  if (!id || !by) {
    const error = new Error('invalid_revocation');
    error.status = 400;
    throw error;
  }
  return serializeNOVAFileWrite(STORE_PATH, async () => {
    const journal = await readJournal();
    const active = activeFrom(journal.events);
    if (!active.some(item => item.reviewId === id)) {
      const error = new Error('review_not_found');
      error.status = 404;
      throw error;
    }
    journal.events.push({
      type: 'revoke', reviewId: id, revokedBy: by,
      revokedAt: new Date().toISOString()
    });
    await writeJournal(journal);
    return { reviewId: id, revoked: true };
  });
}

export async function listNOVAReviewedKnowledge({ includeRevoked = false } = {}) {
  const journal = await readJournal();
  if (!includeRevoked) return activeFrom(journal.events);
  const reviews = new Map();
  for (const event of journal.events) {
    if (event.type === 'review') reviews.set(event.review.reviewId, { ...event.review, revoked: false, superseded: false });
    if (event.type === 'revoke' && reviews.has(event.reviewId)) {
      reviews.set(event.reviewId, { ...reviews.get(event.reviewId), revoked: true,
        revokedBy: event.revokedBy, revokedAt: event.revokedAt });
    }
    if (event.type === 'supersede' && reviews.has(event.reviewId)) {
      reviews.set(event.reviewId, { ...reviews.get(event.reviewId), superseded: true,
        supersededBy: event.supersededBy, supersededAt: event.supersededAt,
        replacementReviewId: event.replacementReviewId });
    }
  }
  return [...reviews.values()];
}

function searchTerms(value) {
  return [...new Set(clean(value, 1200).toLowerCase()
    .match(/[\p{L}\p{N}]{3,}/gu) || [])].slice(0, 40);
}

/**
 * Bounded lexical retrieval of active human-reviewed assessments.
 * Results are historical review records, not facts or a substitute for fresh research.
 */
export async function searchNOVAReviewedKnowledge(query, limit = 5) {
  const terms = searchTerms(query);
  if (!terms.length) return [];
  const boundedLimit = Number.isInteger(limit) ? Math.max(1, Math.min(10, limit)) : 5;
  const reviews = await listNOVAReviewedKnowledge();
  const ranked = [];
  for (const review of reviews) {
    const haystackTerms = new Set(searchTerms([review.claim, review.rationale, review.source].join(' ')));
    const claimTerms = new Set(searchTerms(review.claim));
    const matched = terms.filter(term => haystackTerms.has(term));
    if (!matched.length) continue;
    const claimMatches = terms.filter(term => claimTerms.has(term)).length;
    const score = (claimMatches * 3) + matched.length / terms.length;
    ranked.push({ review, score, matchedTerms: matched.length });
  }
  ranked.sort((a, b) => b.score - a.score ||
    Date.parse(b.review.reviewedAt) - Date.parse(a.review.reviewedAt));
  return ranked.slice(0, boundedLimit).map(({ review, score, matchedTerms }) => ({
    ...review,
    retrieval: { score, matchedTerms, method: 'lexical-overlap' },
    notice: 'Historical human-reviewed assessment; not proof of truth or current validity.'
  }));
}
