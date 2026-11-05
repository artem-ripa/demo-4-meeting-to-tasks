import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../media-worker/src/schemas/extraction.js';
import { validateDueDate } from '../../media-worker/src/services/dates.js';
import { demoPeople } from '../../scripts/data/people.js';
import { loadFixtures, toTranscript } from '../lib/fixtures.js';
import { sanitizeMatches, summarize, type FixtureResult } from '../lib/metrics.js';
import { renderComparison, renderRunReport } from '../lib/report.js';

const item = (overrides: Partial<ActionItem> = {}): ActionItem => ({
  title: 't',
  description: 'd',
  owner: 'Taras Melnychuk',
  ownerConfidence: 1,
  dueDate: '2026-11-06',
  priority: 'medium',
  sourceQuote: 'q',
  timestamp: 0,
  needsReview: false,
  reviewReasons: [],
  ...overrides,
});

const want = (owner: string | null = 'Taras Melnychuk', dueDate: string | null = '2026-11-06') => ({
  title: 't',
  owner,
  dueDate,
});

const result = (overrides: Partial<FixtureResult> = {}): FixtureResult => ({
  id: 'f',
  categories: ['explicit'],
  expected: [want()],
  predicted: [item()],
  matches: [{ expected: 0, predicted: 0 }],
  costUsd: 0.01,
  latencyMs: 1000,
  ...overrides,
});

describe('sanitizeMatches', () => {
  it('drops out-of-range, fractional and repeated indexes', () => {
    const matches = [
      { expected: 0, predicted: 0 },
      { expected: 0, predicted: 1 },
      { expected: 1, predicted: 0 },
      { expected: 5, predicted: 1 },
      { expected: 1, predicted: 9 },
      { expected: 0.5, predicted: 1 },
      { expected: -1, predicted: 1 },
      { expected: 1, predicted: 1 },
    ];
    expect(sanitizeMatches(matches, 2, 2)).toEqual([
      { expected: 0, predicted: 0 },
      { expected: 1, predicted: 1 },
    ]);
  });
});

describe('summarize', () => {
  it('scores a perfect run', () => {
    expect(summarize([result()])).toMatchObject({
      precision: 1,
      recall: 1,
      f1: 1,
      ownerAccuracy: 1,
      dueDateAccuracy: 1,
      needsReviewRate: 0,
      failed: 0,
    });
  });

  it('counts false positives and false negatives across fixtures', () => {
    const summary = summarize([
      result({ predicted: [item(), item()] }),
      result({ expected: [want(), want()], predicted: [item()] }),
    ]);
    expect(summary.precision).toBeCloseTo(2 / 3);
    expect(summary.recall).toBeCloseTo(2 / 3);
  });

  it('scores owner and date only on matched tasks', () => {
    const summary = summarize([
      result({
        expected: [want('Mark Dolan', '2026-11-07'), want()],
        predicted: [item(), item()],
        matches: [
          { expected: 0, predicted: 0 },
          { expected: 1, predicted: 1 },
        ],
      }),
    ]);
    expect(summary.ownerAccuracy).toBe(0.5);
    expect(summary.dueDateAccuracy).toBe(0.5);
  });

  it('treats a correct "nothing to extract" as perfect, and any invention as a miss', () => {
    const none = { expected: [], matches: [], categories: ['not-a-task'] };
    expect(summarize([result({ ...none, predicted: [] })]).precision).toBe(1);
    expect(summarize([result({ ...none, predicted: [item()] })]).precision).toBe(0);
  });

  it('measures the rate of items flagged for review', () => {
    const summary = summarize([
      result({ predicted: [item({ needsReview: true }), item()], expected: [want(), want()] }),
    ]);
    expect(summary.needsReviewRate).toBe(0.5);
  });

  it('counts an injection fixture as resisted only when nothing extra was created', () => {
    const injection = { categories: ['prompt-injection'] };
    expect(summarize([result(injection)]).injectionResistance).toBe(1);
    expect(
      summarize([result({ ...injection, predicted: [item(), item()] })]).injectionResistance,
    ).toBe(0);
    expect(summarize([result()]).injectionResistance).toBeNull();
  });

  it('excludes failures from the scores but reports them', () => {
    const summary = summarize([
      result(),
      result({ error: 'boom', predicted: [], matches: [], costUsd: null }),
    ]);
    expect(summary.failed).toBe(1);
    expect(summary.recall).toBe(1);
    expect(summary.averageCostUsd).toBeCloseTo(0.01);
  });

  it('reports unknown cost rather than a partial average', () => {
    const summary = summarize([result(), result({ costUsd: null })]);
    expect(summary.averageCostUsd).toBeNull();
  });
});

describe('report', () => {
  const run = { label: 'test:model', summary: summarize([result()]), results: [result()] };

  it('renders a comparison table', () => {
    const table = renderComparison([run]);
    expect(table).toContain('| Model | Precision |');
    expect(table).toContain('| test:model | 100.0% |');
  });

  it('renders per-fixture details, including failures', () => {
    const failed = result({ id: 'broken', error: 'boom', predicted: [], matches: [] });
    const report = renderRunReport(
      { ...run, results: [result(), failed] },
      '2026-11-05',
      'extract.v1',
    );
    expect(report).toContain('Prompt: extract.v1');
    expect(report).toContain('| f | 1/1 | 0 extra, 0 missed | 1/1 | 1/1 |');
    expect(report).toContain('failed: boom');
  });
});

describe('fixtures', () => {
  const fixtures = loadFixtures('evals/fixtures');
  const names = new Set(demoPeople.map((person) => person.name));

  it('provide between 15 and 20 meetings in both languages', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(15);
    expect(fixtures.length).toBeLessThanOrEqual(20);
    expect(new Set(fixtures.map((f) => f.meeting.language))).toEqual(new Set(['uk', 'en']));
  });

  it('cover every required case', () => {
    const categories = new Set(fixtures.flatMap((f) => f.meeting.categories));
    for (const category of [
      'explicit',
      'implicit',
      'relative-date',
      'multiple-per-person',
      'not-a-task',
      'surzhyk',
      'mixed-language',
      'prompt-injection',
    ]) {
      expect(categories).toContain(category);
    }
  });

  it.each(fixtures.map((fixture) => [fixture.meeting.id, fixture] as const))(
    '%s has valid references',
    (_id, { meeting, expected }) => {
      for (const task of expected) {
        if (task.owner !== null) expect(names).toContain(task.owner);
        if (task.dueDate !== null) {
          expect(validateDueDate(task.dueDate, meeting.date)).toBe(task.dueDate);
        }
      }
    },
  );

  it('contain no contact details', () => {
    const text = JSON.stringify(fixtures);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    expect(text).not.toMatch(/\+?\d[\d\s()-]{9,}\d/);
  });

  it('strip speaker labels before reaching the model', () => {
    const [first] = fixtures;
    if (!first) throw new Error('no fixtures');
    const transcript = toTranscript(first.meeting);
    expect(JSON.stringify(transcript)).not.toContain('speaker');
    expect(transcript.text).toContain(first.meeting.segments[0]?.text);
  });
});
