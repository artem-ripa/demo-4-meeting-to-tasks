import type { TranscriptSegment } from '../schemas/transcript.js';

const TIMESTAMP_MARKER = /\[\d+(?:\.\d+)?\]/g;

/** Case, punctuation and spacing differences are STT noise, not hallucination. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(TIMESTAMP_MARKER, ' ')
    .replace(/['’ʼ`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export type QuoteVerifier = (quote: string) => { found: boolean; timestamp: number | null };

interface IndexedSegment {
  offset: number;
  start: number;
}

/**
 * Prepares a transcript for repeated lookups. A found quote also gets its real timestamp
 * from the segment where it begins, which is more reliable than the one the model reports.
 */
export function createQuoteVerifier(
  text: string,
  segments: readonly TranscriptSegment[],
): QuoteVerifier {
  const index: IndexedSegment[] = [];
  let corpus = '';
  for (const segment of segments) {
    const normalized = normalizeText(segment.text);
    if (!normalized) continue;
    if (corpus) corpus += ' ';
    index.push({ offset: corpus.length, start: segment.start });
    corpus += normalized;
  }
  if (!corpus) corpus = normalizeText(text);

  return (quote) => {
    const needle = normalizeText(quote);
    if (!needle) return { found: false, timestamp: null };
    const position = corpus.indexOf(needle);
    if (position < 0) return { found: false, timestamp: null };
    const segment = index.findLast((entry) => entry.offset <= position);
    return { found: true, timestamp: segment?.start ?? null };
  };
}
