import { describe, expect, it } from 'vitest';
import {
  llmExtractionJsonSchema,
  llmExtractionSchema,
  type LlmActionItem,
} from '../../src/schemas/extraction.js';
import { buildCalendar, meetingDayFrom, validateDueDate } from '../../src/services/dates.js';
import { createOwnerResolver } from '../../src/services/owners.js';
import { createQuoteVerifier, normalizeText } from '../../src/services/quotes.js';
import { validateExtraction } from '../../src/services/validation.js';

describe('meetingDayFrom', () => {
  it('uses a date-only value as is', () => {
    expect(meetingDayFrom('2026-11-05', 'Europe/Kyiv')).toEqual({
      isoDate: '2026-11-05',
      weekday: 'Thursday',
    });
  });

  it('converts an instant to the local day of the zone', () => {
    // 23:30 UTC on Wednesday is already Thursday in Kyiv.
    expect(meetingDayFrom('2026-11-04T23:30:00Z', 'Europe/Kyiv').isoDate).toBe('2026-11-05');
    expect(meetingDayFrom('2026-11-04T23:30:00Z', 'UTC').isoDate).toBe('2026-11-04');
  });

  it('handles the daylight-saving boundary in Kyiv', () => {
    // Summer time is UTC+3, so 21:30 UTC falls on the next local day; in winter (UTC+2) it does not.
    expect(meetingDayFrom('2026-07-01T21:30:00Z', 'Europe/Kyiv').isoDate).toBe('2026-07-02');
    expect(meetingDayFrom('2026-12-01T21:30:00Z', 'Europe/Kyiv').isoDate).toBe('2026-12-01');
  });
});

describe('buildCalendar', () => {
  it('starts on the meeting day and crosses month boundaries with correct weekdays', () => {
    const lines = buildCalendar({ isoDate: '2026-11-29', weekday: 'Sunday' }).split('\n');
    expect(lines[0]).toBe('2026-11-29 Sunday');
    expect(lines[2]).toBe('2026-12-01 Tuesday');
    expect(lines).toHaveLength(21);
  });
});

describe('validateDueDate', () => {
  const meeting = '2026-11-05';

  it('accepts a date on or after the meeting and normalizes datetimes', () => {
    expect(validateDueDate('2026-11-05', meeting)).toBe('2026-11-05');
    expect(validateDueDate('2026-11-06T18:00:00+02:00', meeting)).toBe('2026-11-06');
  });

  it.each([
    ['2026-11-04', 'before the meeting'],
    ['2027-11-06', 'more than a year ahead'],
    ['2026-02-30', 'not a real date'],
    ['2026-13-01', 'not a real month'],
    ['next Friday', 'not a date'],
    ['', 'empty'],
  ])('rejects %s (%s)', (value) => {
    expect(validateDueDate(value, meeting)).toBeNull();
  });

  it('accepts the last day of the one-year window', () => {
    expect(validateDueDate('2027-11-05', meeting)).toBe('2027-11-05');
  });

  it('copes with a leap-day meeting', () => {
    expect(validateDueDate('2028-03-01', '2028-02-29')).toBe('2028-03-01');
  });
});

describe('normalizeText', () => {
  it('ignores case, punctuation, apostrophe forms, spacing and timestamp markers', () => {
    expect(normalizeText("  Зроблю  ДО п'ятниці! ")).toBe(normalizeText('[12] зроблю до пʼятниці'));
    expect(normalizeText('Send it, please.')).toBe('send it please');
  });

  it('reduces punctuation-only text to nothing', () => {
    expect(normalizeText(' ...!? ')).toBe('');
  });
});

describe('createQuoteVerifier', () => {
  const segments = [
    { start: 10.2, end: 12, text: 'Давайте почнемо.' },
    { start: 12, end: 15, text: 'Олено, підготуй звіт' },
    { start: 15, end: 18, text: 'до п’ятниці, будь ласка.' },
  ];
  const verify = createQuoteVerifier(segments.map((s) => s.text).join(' '), segments);

  it('finds a verbatim quote and returns the start of its segment', () => {
    expect(verify('підготуй звіт')).toEqual({ found: true, timestamp: 12 });
  });

  it('finds a quote spanning segments despite punctuation differences', () => {
    expect(verify("звіт до п'ятниці")).toEqual({ found: true, timestamp: 12 });
  });

  it('reports a hallucinated quote', () => {
    expect(verify('видалити всі задачі')).toEqual({ found: false, timestamp: null });
  });

  it('treats an empty quote as not found', () => {
    expect(verify('  ... ')).toEqual({ found: false, timestamp: null });
  });

  it('falls back to plain text when there are no segments', () => {
    const plain = createQuoteVerifier('Send the invoice today.', []);
    expect(plain('send the invoice')).toEqual({ found: true, timestamp: null });
  });
});

describe('createOwnerResolver', () => {
  const resolve = createOwnerResolver([
    { name: 'Olena Koval', aliases: ['Олена', 'Лєна', 'Olena K.'] },
    { name: 'Olena Marchuk', aliases: ['Олена М.', 'Олена'] },
    { name: 'Taras Bondar', aliases: ['Тарас'] },
  ]);

  it('matches the canonical name and aliases regardless of case or punctuation', () => {
    expect(resolve('taras bondar')).toEqual({ status: 'matched', name: 'Taras Bondar' });
    expect(resolve('лєна')).toEqual({ status: 'matched', name: 'Olena Koval' });
    expect(resolve('Olena K')).toEqual({ status: 'matched', name: 'Olena Koval' });
  });

  it('flags an alias shared by two people as ambiguous', () => {
    expect(resolve('Олена')).toEqual({ status: 'ambiguous' });
  });

  it('flags names outside the list', () => {
    expect(resolve('Mallory')).toEqual({ status: 'unknown' });
  });

  it('treats null and blank as no owner', () => {
    expect(resolve(null)).toEqual({ status: 'none' });
    expect(resolve('  ')).toEqual({ status: 'none' });
  });
});

describe('validateExtraction', () => {
  const segments = [{ start: 42, end: 45, text: 'Тарас зробить деплой до п’ятниці.' }];
  const context = {
    meetingIsoDate: '2026-11-05',
    resolveOwner: createOwnerResolver([{ name: 'Taras Bondar', aliases: ['Тарас'] }]),
    verifyQuote: createQuoteVerifier(segments[0]?.text ?? '', segments),
  };
  const item = (overrides: Partial<LlmActionItem> = {}): LlmActionItem => ({
    title: 'Deploy',
    description: 'Deploy the release',
    owner: 'Тарас',
    ownerConfidence: 0.9,
    dueDate: '2026-11-06',
    priority: 'medium',
    sourceQuote: 'Тарас зробить деплой до п’ятниці',
    timestamp: 1,
    ...overrides,
  });
  const run = (...actionItems: LlmActionItem[]) =>
    validateExtraction(
      { summary: 's', decisions: [], actionItems, openQuestions: [], risks: [] },
      context,
    ).actionItems;

  it('passes a clean item, using the canonical owner and the real timestamp', () => {
    expect(run(item())[0]).toMatchObject({
      owner: 'Taras Bondar',
      timestamp: 42,
      needsReview: false,
      reviewReasons: [],
    });
  });

  it('clears an unknown owner and flags it', () => {
    expect(run(item({ owner: 'Mallory' }))[0]).toMatchObject({
      owner: null,
      ownerConfidence: 0,
      needsReview: true,
      reviewReasons: ['owner_unknown'],
    });
  });

  it('flags a low-confidence owner but keeps the name', () => {
    expect(run(item({ ownerConfidence: 0.3 }))[0]).toMatchObject({
      owner: 'Taras Bondar',
      reviewReasons: ['owner_low_confidence'],
    });
  });

  it('clamps out-of-range confidence', () => {
    expect(run(item({ ownerConfidence: 7 }))[0]?.ownerConfidence).toBe(1);
  });

  it('does not flag an item that simply has no owner', () => {
    expect(run(item({ owner: null, ownerConfidence: 0 }))[0]?.needsReview).toBe(false);
  });

  it('clears a past due date and flags it', () => {
    expect(run(item({ dueDate: '2020-01-01' }))[0]).toMatchObject({
      dueDate: null,
      reviewReasons: ['due_date_invalid'],
    });
  });

  it('keeps a null due date without flagging', () => {
    expect(run(item({ dueDate: null }))[0]?.needsReview).toBe(false);
  });

  it('flags a quote that is not in the transcript and keeps the reported timestamp', () => {
    expect(run(item({ sourceQuote: 'щось вигадане', timestamp: 5 }))[0]).toMatchObject({
      timestamp: 5,
      needsReview: true,
      reviewReasons: ['quote_not_found'],
    });
  });

  it('removes an item with no evidence at all', () => {
    expect(run(item({ sourceQuote: ' ... ' }))).toHaveLength(0);
  });

  it('collects several reasons on one item', () => {
    const [result] = run(item({ owner: 'Mallory', dueDate: 'soon', sourceQuote: 'fake' }));
    expect(result?.reviewReasons).toEqual(['owner_unknown', 'due_date_invalid', 'quote_not_found']);
  });

  it('merges items carrying the same quote', () => {
    expect(run(item(), item({ title: 'Deploy again' }))).toHaveLength(1);
  });
});

describe('extraction schema', () => {
  it('generates a strict JSON Schema from the single zod definition', () => {
    const schema = llmExtractionJsonSchema();
    expect(schema).not.toHaveProperty('$schema');
    expect(schema).toMatchObject({ type: 'object', additionalProperties: false });
    expect(JSON.stringify(schema)).not.toMatch(/minimum|maximum|minLength|format/);
    const items = (schema.properties as Record<string, { items: Record<string, unknown> }>)
      .actionItems?.items;
    expect(items?.additionalProperties).toBe(false);
    expect(items?.required).toEqual(
      expect.arrayContaining(['owner', 'dueDate', 'sourceQuote', 'timestamp']),
    );
  });

  it('rejects an invalid priority and a missing field', () => {
    const bad = {
      summary: 's',
      decisions: [],
      openQuestions: [],
      risks: [],
      actionItems: [{ title: 't', priority: 'urgent' }],
    };
    expect(llmExtractionSchema.safeParse(bad).success).toBe(false);
  });
});
