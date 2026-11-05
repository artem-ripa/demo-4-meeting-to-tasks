import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '../../evals/lib/fixtures.js';
import { DEMO_FIXTURES, renderConcatList, voiceFor } from '../lib/demo-audio.js';

describe('demo audio', () => {
  it('uses existing fixtures', () => {
    for (const id of DEMO_FIXTURES)
      expect(existsSync(`evals/fixtures/${id}/meeting.json`)).toBe(true);
  });

  it('gives speakers in demo meetings different voices', () => {
    const fixtures = loadFixtures('evals/fixtures').filter(({ meeting }) =>
      (DEMO_FIXTURES as readonly string[]).includes(meeting.id),
    );
    for (const { meeting } of fixtures) {
      const speakers = new Set(meeting.segments.map((segment) => segment.speaker));
      const voices = new Set([...speakers].map(voiceFor));
      expect(voices.size).toBe(speakers.size);
    }
  });

  it('falls back to a default voice', () => {
    expect(voiceFor('unknown')).toBe('alloy');
  });

  it('quotes paths for the ffmpeg concat format', () => {
    expect(renderConcatList(['/a/1.mp3', "/b/it's.mp3"])).toBe(
      "file '/a/1.mp3'\nfile '/b/it'\\''s.mp3'",
    );
  });
});
