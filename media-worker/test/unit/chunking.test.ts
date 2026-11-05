import { describe, expect, it } from 'vitest';
import {
  maxChunkSeconds,
  mergeTranscripts,
  parseSilenceLog,
  planChunks,
} from '../../src/services/chunking.js';

const sumDurations = (chunks: { duration: number }[]) =>
  chunks.reduce((total, chunk) => total + chunk.duration, 0);

describe('maxChunkSeconds', () => {
  it('stays below the byte limit at the average bitrate', () => {
    const seconds = maxChunkSeconds(100_000_000, 10_000, 20_000_000);
    expect(seconds).toBeLessThan(2000);
    expect(seconds).toBeGreaterThan(1800);
  });
});

describe('parseSilenceLog', () => {
  it('pairs starts with ends and ignores other lines', () => {
    const log = [
      '[silencedetect @ 0x1] silence_start: 10.5',
      'frame=  1 fps=0',
      '[silencedetect @ 0x1] silence_end: 12.5 | silence_duration: 2',
      '[silencedetect @ 0x1] silence_start: -0.01',
      '[silencedetect @ 0x1] silence_end: 1 | silence_duration: 1',
    ].join('\n');
    expect(parseSilenceLog(log)).toEqual([
      { start: 10.5, end: 12.5 },
      { start: 0, end: 1 },
    ]);
  });

  it('drops a trailing start without an end', () => {
    expect(parseSilenceLog('silence_start: 5')).toEqual([]);
  });
});

describe('planChunks', () => {
  it('returns one chunk when the recording fits', () => {
    expect(planChunks(100, 200, [])).toEqual([{ start: 0, duration: 100 }]);
  });

  it('cuts at the limit when there is no pause nearby', () => {
    const chunks = planChunks(250, 100, []);
    expect(chunks.map((chunk) => chunk.start)).toEqual([0, 100, 200]);
    expect(sumDurations(chunks)).toBeCloseTo(250);
  });

  it('prefers the latest pause within the search window', () => {
    const silences = [
      { start: 92, end: 94 },
      { start: 96, end: 98 },
    ];
    const chunks = planChunks(150, 100, silences);
    expect(chunks[0]).toEqual({ start: 0, duration: 97 });
    expect(chunks[1]?.start).toBe(97);
  });

  it('ignores pauses before the window so chunks are not needlessly short', () => {
    const chunks = planChunks(150, 100, [{ start: 40, end: 42 }]);
    expect(chunks[0]?.duration).toBe(100);
  });

  it('never produces a chunk above the limit and always covers the recording', () => {
    const silences = Array.from({ length: 40 }, (_, i) => ({ start: i * 37, end: i * 37 + 1 }));
    const chunks = planChunks(1500, 200, silences);
    for (const chunk of chunks) expect(chunk.duration).toBeLessThanOrEqual(200);
    expect(sumDurations(chunks)).toBeCloseTo(1500);
  });
});

describe('mergeTranscripts', () => {
  const part = (offset: number, text: string, language: string | null, start: number) => ({
    offset,
    transcript: {
      text,
      language,
      durationSeconds: 10,
      segments: [{ start, end: start + 2, text: ` ${text} ` }],
    },
  });

  it('shifts timestamps by chunk offset and joins text', () => {
    const merged = mergeTranscripts([part(0, 'one', null, 1), part(100.5, 'two', 'uk', 1)], 110);
    expect(merged.text).toBe('one two');
    expect(merged.language).toBe('uk');
    expect(merged.durationSeconds).toBe(110);
    expect(merged.segments).toEqual([
      { start: 1, end: 3, text: 'one' },
      { start: 101.5, end: 103.5, text: 'two' },
    ]);
  });

  it('skips empty chunks without leaving double spaces', () => {
    const merged = mergeTranscripts(
      [part(0, 'a', null, 0), part(5, '  ', null, 0), part(9, 'b', null, 0)],
      12,
    );
    expect(merged.text).toBe('a b');
  });
});
