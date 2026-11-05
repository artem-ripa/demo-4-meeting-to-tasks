import type { Transcript } from '../schemas/transcript.js';

export interface SilenceRange {
  start: number;
  end: number;
}

export interface ChunkRange {
  start: number;
  duration: number;
}

/** Margin for bitrate variation, since cuts are planned from the average bitrate. */
const SIZE_SAFETY_FACTOR = 0.95;
/** How far before the size-based limit a chunk may end in order to land on a pause. */
const SILENCE_SEARCH_FRACTION = 0.1;

export function maxChunkSeconds(
  fileBytes: number,
  durationSeconds: number,
  maxChunkBytes: number,
): number {
  return (durationSeconds * maxChunkBytes * SIZE_SAFETY_FACTOR) / fileBytes;
}

export function parseSilenceLog(log: string): SilenceRange[] {
  const silences: SilenceRange[] = [];
  let start: number | undefined;
  for (const line of log.split('\n')) {
    const startMatch = /silence_start: (-?[\d.]+)/.exec(line);
    if (startMatch?.[1]) start = Math.max(0, Number(startMatch[1]));
    const endMatch = /silence_end: ([\d.]+)/.exec(line);
    if (endMatch?.[1] && start !== undefined) {
      silences.push({ start, end: Number(endMatch[1]) });
      start = undefined;
    }
  }
  return silences;
}

function findCutPoint(
  chunkStart: number,
  limit: number,
  searchWindow: number,
  silences: readonly SilenceRange[],
): number {
  const earliest = limit - searchWindow;
  let best = limit;
  let found = false;
  for (const silence of silences) {
    const midpoint = (silence.start + silence.end) / 2;
    if (midpoint > chunkStart && midpoint >= earliest && midpoint <= limit) {
      best = midpoint;
      found = true;
    }
  }
  return found ? best : limit;
}

/**
 * Splits a recording into ranges no longer than `maxSeconds`, preferring pauses so that
 * words are not cut in half. Cuts only ever move earlier, which keeps the size guarantee.
 */
export function planChunks(
  durationSeconds: number,
  maxSeconds: number,
  silences: readonly SilenceRange[],
): ChunkRange[] {
  if (durationSeconds <= maxSeconds) return [{ start: 0, duration: durationSeconds }];
  const chunks: ChunkRange[] = [];
  const searchWindow = maxSeconds * SILENCE_SEARCH_FRACTION;
  let start = 0;
  while (durationSeconds - start > maxSeconds) {
    const cut = findCutPoint(start, start + maxSeconds, searchWindow, silences);
    chunks.push({ start, duration: cut - start });
    start = cut;
  }
  chunks.push({ start, duration: durationSeconds - start });
  return chunks;
}

const roundToMillis = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** Stitches per-chunk transcripts into one, shifting timestamps by each chunk's offset. */
export function mergeTranscripts(
  parts: readonly { offset: number; transcript: Transcript }[],
  durationSeconds: number,
): Transcript {
  return {
    text: parts
      .map((part) => part.transcript.text.trim())
      .filter(Boolean)
      .join(' '),
    language: parts.find((part) => part.transcript.language)?.transcript.language ?? null,
    durationSeconds,
    segments: parts.flatMap(({ offset, transcript }) =>
      transcript.segments.map((segment) => ({
        start: roundToMillis(segment.start + offset),
        end: roundToMillis(segment.end + offset),
        text: segment.text.trim(),
      })),
    ),
  };
}
