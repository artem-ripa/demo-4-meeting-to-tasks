import type {
  ActionItem,
  Extraction,
  LlmActionItem,
  LlmExtraction,
  ReviewReason,
} from '../schemas/extraction.js';
import { validateDueDate } from './dates.js';
import type { OwnerResolver } from './owners.js';
import { normalizeText, type QuoteVerifier } from './quotes.js';

const LOW_OWNER_CONFIDENCE = 0.6;

export interface ValidationContext {
  meetingIsoDate: string;
  resolveOwner: OwnerResolver;
  verifyQuote: QuoteVerifier;
}

const clampConfidence = (value: number) => Math.min(1, Math.max(0, value));

function checkOwner(item: LlmActionItem, context: ValidationContext) {
  const confidence = clampConfidence(item.ownerConfidence);
  const resolution = context.resolveOwner(item.owner);
  switch (resolution.status) {
    case 'matched': {
      const reasons: ReviewReason[] =
        confidence < LOW_OWNER_CONFIDENCE ? ['owner_low_confidence'] : [];
      return { owner: resolution.name, ownerConfidence: confidence, reasons };
    }
    case 'unknown':
      return { owner: null, ownerConfidence: 0, reasons: ['owner_unknown' as const] };
    case 'ambiguous':
      return { owner: null, ownerConfidence: 0, reasons: ['owner_ambiguous' as const] };
    case 'none':
      return { owner: null, ownerConfidence: 0, reasons: [] };
  }
}

function checkDueDate(item: LlmActionItem, context: ValidationContext) {
  if (item.dueDate === null) return { dueDate: null, reasons: [] };
  const dueDate = validateDueDate(item.dueDate, context.meetingIsoDate);
  return { dueDate, reasons: dueDate ? [] : ['due_date_invalid' as const] };
}

function checkQuote(item: LlmActionItem, context: ValidationContext) {
  const { found, timestamp } = context.verifyQuote(item.sourceQuote);
  return {
    timestamp: found ? (timestamp ?? item.timestamp) : item.timestamp,
    reasons: found ? [] : ['quote_not_found' as const],
  };
}

function validateItem(item: LlmActionItem, context: ValidationContext): ActionItem {
  const owner = checkOwner(item, context);
  const due = checkDueDate(item, context);
  const quote = checkQuote(item, context);
  const reviewReasons: ReviewReason[] = [...owner.reasons, ...due.reasons, ...quote.reasons];
  return {
    ...item,
    owner: owner.owner,
    ownerConfidence: owner.ownerConfidence,
    dueDate: due.dueDate,
    timestamp: quote.timestamp,
    needsReview: reviewReasons.length > 0,
    reviewReasons,
  };
}

/** The same quote extracted twice, typically where map-reduce parts meet, is one task. */
function dropDuplicateQuotes(items: readonly ActionItem[]): ActionItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = normalizeText(item.sourceQuote);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The code-level guard against model mistakes and hallucinations. It never trusts the
 * model: unsupported values are cleared and the item is flagged for the human reviewer.
 * An item with no quote at all has no evidence, so it is removed rather than flagged.
 */
export function validateExtraction(raw: LlmExtraction, context: ValidationContext): Extraction {
  const withEvidence = raw.actionItems.filter((item) => normalizeText(item.sourceQuote) !== '');
  return {
    ...raw,
    actionItems: dropDuplicateQuotes(withEvidence.map((item) => validateItem(item, context))),
  };
}
