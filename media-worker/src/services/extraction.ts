import { AppError } from '../lib/errors.js';
import { mapWithConcurrency } from '../lib/concurrency.js';
import type { LlmClient } from '../providers/llm.js';
import {
  llmExtractionJsonSchema,
  llmExtractionSchema,
  type ExtractRequest,
  type Extraction,
  type LlmExtraction,
} from '../schemas/extraction.js';
import type { TranscriptSegment } from '../schemas/transcript.js';
import { meetingDayFrom, type MeetingDay } from './dates.js';
import { createOwnerResolver } from './owners.js';
import type { Pricing, TokenUsage } from './pricing.js';
import {
  appendRepairNote,
  buildExtractUserMessage,
  buildReduceUserMessage,
  EXTRACT_PROMPT_VERSION,
  renderTranscriptBody,
  type PromptSet,
} from './prompts.js';
import { createQuoteVerifier } from './quotes.js';
import { validateExtraction } from './validation.js';

export interface ExtractionConfig {
  timeZone: string;
  maxRepairAttempts: number;
  contextCharLimit: number;
  mapConcurrency?: number;
}

export interface ExtractionResult {
  extraction: Extraction;
  promptVersion: string;
  model: string;
  usage: TokenUsage;
  costUsd: number | null;
  parts: number;
}

export interface ExtractionService {
  extract(request: ExtractRequest): Promise<ExtractionResult>;
}

interface Deps {
  llm: LlmClient;
  prompts: PromptSet;
  pricing: Pricing;
  config: ExtractionConfig;
}

interface LlmRun {
  value: LlmExtraction;
  model: string;
  usage: TokenUsage;
  costUsd: number | null;
}

const SCHEMA_NAME = 'meeting_extraction';
const DEFAULT_MAP_CONCURRENCY = 3;

function describeProblems(text: string): string | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return 'The response was not valid JSON.';
  }
  const parsed = llmExtractionSchema.safeParse(json);
  if (parsed.success) return null;
  return parsed.error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
}

const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

const addCosts = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

/** Splits on segment boundaries. Long stretches without segments are split by length. */
function splitTranscript(
  text: string,
  segments: readonly TranscriptSegment[],
  limit: number,
): string[] {
  const lines = renderTranscriptBody(text, segments).split('\n');
  const parts: string[] = [];
  let current = '';
  for (const rawLine of lines) {
    for (let start = 0; start < rawLine.length || start === 0; start += limit) {
      const line = rawLine.slice(start, start + limit);
      if (current && current.length + line.length + 1 > limit) {
        parts.push(current);
        current = '';
      }
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) parts.push(current);
  return parts;
}

export function createExtractionService(deps: Deps): ExtractionService {
  const { llm, prompts, pricing, config } = deps;
  const schema = llmExtractionJsonSchema();

  /** Calls the model until the response satisfies the schema, feeding back what was wrong. */
  async function completeValid(system: string, user: string): Promise<LlmRun> {
    let usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    let costUsd: number | null = 0;
    let message = user;
    for (let attempt = 0; attempt <= config.maxRepairAttempts; attempt += 1) {
      const response = await llm.complete({
        system,
        user: message,
        schemaName: SCHEMA_NAME,
        schema,
      });
      usage = addUsage(usage, response.usage);
      costUsd = addCosts(costUsd, pricing.llmCostUsd(response.model, response.usage));
      const problems = describeProblems(response.text);
      if (problems === null) {
        const value = llmExtractionSchema.parse(JSON.parse(response.text));
        return { value, model: response.model, usage, costUsd };
      }
      message = appendRepairNote(user, problems);
    }
    throw new AppError(
      'EXTRACTION_INVALID',
      'The model did not return a valid structure after repair attempts',
      502,
    );
  }

  function extractPart(body: string, request: ExtractRequest, day: MeetingDay) {
    const user = buildExtractUserMessage({
      title: request.meeting.title,
      day,
      timeZone: config.timeZone,
      participants: request.participants,
      transcriptBody: body,
    });
    return completeValid(prompts.extract, user);
  }

  async function runMapReduce(parts: readonly string[], request: ExtractRequest, day: MeetingDay) {
    const concurrency = config.mapConcurrency ?? DEFAULT_MAP_CONCURRENCY;
    const mapped = await mapWithConcurrency(parts, concurrency, (body) =>
      extractPart(body, request, day),
    );
    const reduced = await completeValid(
      prompts.reduce,
      buildReduceUserMessage(mapped.map((run) => run.value)),
    );
    return {
      ...reduced,
      usage: mapped.reduce((total, run) => addUsage(total, run.usage), reduced.usage),
      costUsd: mapped.reduce((total, run) => addCosts(total, run.costUsd), reduced.costUsd),
    };
  }

  return {
    async extract(request) {
      const { text, segments } = request.transcript;
      const day = meetingDayFrom(request.meeting.date, config.timeZone);
      const parts = splitTranscript(text, segments, config.contextCharLimit);
      const run =
        parts.length > 1
          ? await runMapReduce(parts, request, day)
          : await extractPart(parts[0] ?? '', request, day);

      return {
        extraction: validateExtraction(run.value, {
          meetingIsoDate: day.isoDate,
          resolveOwner: createOwnerResolver(request.participants),
          verifyQuote: createQuoteVerifier(text, segments),
        }),
        promptVersion: EXTRACT_PROMPT_VERSION,
        model: run.model,
        usage: run.usage,
        costUsd: run.costUsd,
        parts: parts.length,
      };
    },
  };
}
