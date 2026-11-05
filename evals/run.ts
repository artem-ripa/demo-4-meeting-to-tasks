/**
 * Runs extraction over the invented fixtures with real models and scores the results.
 *
 *   npm run eval -- --models anthropic:claude-opus-5-5,openai:gpt-6.1-sol --limit 5
 *
 * Costs real money. Models are judged by a separate model, set with EVAL_JUDGE_MODEL.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { z } from 'zod';
import { mapWithConcurrency } from '../media-worker/src/lib/concurrency.js';
import { createAnthropicLlm } from '../media-worker/src/providers/anthropic.js';
import type { LlmClient, LlmEffort } from '../media-worker/src/providers/llm.js';
import { createOpenAiLlm } from '../media-worker/src/providers/openai.js';
import type { ActionItem, JsonSchema } from '../media-worker/src/schemas/extraction.js';
import { createExtractionService } from '../media-worker/src/services/extraction.js';
import { loadPricing } from '../media-worker/src/services/pricing.js';
import { EXTRACT_PROMPT_VERSION, loadPrompts } from '../media-worker/src/services/prompts.js';
import { demoPeople } from '../scripts/data/people.js';
import { runScript } from '../scripts/lib/env.js';
import { loadFixtures, toTranscript, type ExpectedTask, type Fixture } from './lib/fixtures.js';
import { sanitizeMatches, summarize, type FixtureResult, type TaskMatch } from './lib/metrics.js';
import { renderComparison, renderRunReport, type ModelRun } from './lib/report.js';

const FIXTURES_DIR = 'evals/fixtures';
const RESULTS_DIR = 'evals/results';
const CONCURRENCY = 3;
const LLM_TIMEOUT_MS = 600_000;

const judgeSchema = z.object({
  matches: z.array(z.object({ expected: z.number(), predicted: z.number() })),
});

function createLlm(provider: string, model: string, effort: LlmEffort): LlmClient {
  const options = { timeout: LLM_TIMEOUT_MS, maxRetries: 0 };
  if (provider === 'anthropic') {
    return createAnthropicLlm({ client: new Anthropic(options), model, effort });
  }
  if (provider === 'openai') {
    return createOpenAiLlm({ client: new OpenAI(options), model, effort });
  }
  throw new Error(`Unknown provider "${provider}". Use anthropic or openai.`);
}

function parseModelSpec(spec: string) {
  const [provider, model] = spec.split(':');
  if (!provider || !model) throw new Error(`Expected provider:model, got "${spec}"`);
  return { provider, model };
}

async function judge(
  llm: LlmClient,
  system: string,
  expected: readonly ExpectedTask[],
  predicted: readonly ActionItem[],
): Promise<TaskMatch[]> {
  if (expected.length === 0 || predicted.length === 0) return [];
  const list = (titles: readonly string[]) => titles.map((title, i) => `${i}: ${title}`).join('\n');
  const user = [
    '<reference_tasks>',
    list(expected.map((task) => task.title)),
    '</reference_tasks>',
    '<predicted_tasks>',
    list(predicted.map((task) => `${task.title}. ${task.description}`)),
    '</predicted_tasks>',
  ].join('\n');
  const schema: JsonSchema = z.toJSONSchema(judgeSchema, { io: 'output' });
  delete schema.$schema;
  const response = await llm.complete({ system, user, schemaName: 'task_matches', schema });
  const { matches } = judgeSchema.parse(JSON.parse(response.text));
  return sanitizeMatches(matches, expected.length, predicted.length);
}

async function runModel(
  spec: { provider: string; model: string },
  fixtures: readonly Fixture[],
  judgeLlm: LlmClient,
  judgeSystem: string,
  effort: LlmEffort,
): Promise<ModelRun> {
  const label = `${spec.provider}:${spec.model}`;
  const extraction = createExtractionService({
    llm: createLlm(spec.provider, spec.model, effort),
    prompts: await loadPrompts('media-worker/prompts'),
    pricing: await loadPricing('media-worker/config/pricing.json'),
    config: { timeZone: 'Europe/Kyiv', maxRepairAttempts: 2, contextCharLimit: 400_000 },
  });

  const results = await mapWithConcurrency(
    fixtures,
    CONCURRENCY,
    async ({ meeting, expected }): Promise<FixtureResult> => {
      const startedAt = Date.now();
      const base = { id: meeting.id, categories: meeting.categories, expected };
      try {
        const result = await extraction.extract({
          transcript: toTranscript(meeting),
          meeting: { title: meeting.title, date: meeting.date },
          participants: demoPeople.map(({ name, aliases }) => ({ name, aliases: [...aliases] })),
        });
        const latencyMs = Date.now() - startedAt;
        const predicted = result.extraction.actionItems;
        const matches = await judge(judgeLlm, judgeSystem, expected, predicted);
        console.log(`  ${meeting.id}: ${matches.length}/${expected.length} matched`);
        return { ...base, predicted, matches, costUsd: result.costUsd, latencyMs };
      } catch (error) {
        const code = error instanceof Error ? error.message : 'unknown error';
        console.log(`  ${meeting.id}: failed (${code})`);
        return {
          ...base,
          predicted: [],
          matches: [],
          costUsd: null,
          latencyMs: Date.now() - startedAt,
          error: code,
        };
      }
    },
  );
  return { label, summary: summarize(results), results };
}

runScript(async () => {
  const { values } = parseArgs({
    options: {
      models: {
        type: 'string',
        default: 'anthropic:claude-opus-5-5,anthropic:claude-sonnet-5-5,openai:gpt-6.1-sol',
      },
      limit: { type: 'string' },
      effort: { type: 'string', default: 'high' },
    },
  });
  const effort = z.enum(['low', 'medium', 'high']).parse(values.effort);
  const fixtures = loadFixtures(FIXTURES_DIR).slice(0, Number(values.limit ?? Infinity));
  const judgeModel = process.env.EVAL_JUDGE_MODEL ?? 'claude-sonnet-5-5';
  const judgeLlm = createLlm('anthropic', judgeModel, 'low');
  const judgeSystem = readFileSync('evals/judge.v1.md', 'utf8');
  const date = new Date().toISOString().slice(0, 10);

  mkdirSync(RESULTS_DIR, { recursive: true });
  const runs: ModelRun[] = [];
  for (const spec of values.models.split(',').map(parseModelSpec)) {
    console.log(`\n${spec.provider}:${spec.model}`);
    const run = await runModel(spec, fixtures, judgeLlm, judgeSystem, effort);
    runs.push(run);
    const file = `${date}-${spec.model}.md`.replaceAll(/[^\w.-]/g, '_');
    writeFileSync(join(RESULTS_DIR, file), renderRunReport(run, date, EXTRACT_PROMPT_VERSION));
  }
  console.log(`\n${renderComparison(runs)}`);
});
