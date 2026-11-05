import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const pricingSchema = z.object({
  stt: z.record(z.string(), z.object({ perMinute: z.number().nonnegative() })),
  llm: z.record(
    z.string(),
    z.object({
      inputPerMTok: z.number().nonnegative(),
      outputPerMTok: z.number().nonnegative(),
    }),
  ),
});

export type PricingTable = z.infer<typeof pricingSchema>;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface Pricing {
  /** Returns null when the model has no configured rate: unknown cost beats a wrong one. */
  sttCostUsd(model: string, audioSeconds: number): number | null;
  llmCostUsd(model: string, usage: TokenUsage): number | null;
}

const roundUsd = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

export function createPricing(table: PricingTable): Pricing {
  return {
    sttCostUsd(model, audioSeconds) {
      const rate = table.stt[model];
      return rate ? roundUsd((audioSeconds / 60) * rate.perMinute) : null;
    },
    llmCostUsd(model, usage) {
      const rate = table.llm[model];
      if (!rate) return null;
      const input = (usage.inputTokens / 1_000_000) * rate.inputPerMTok;
      const output = (usage.outputTokens / 1_000_000) * rate.outputPerMTok;
      return roundUsd(input + output);
    },
  };
}

export async function loadPricing(path: string): Promise<Pricing> {
  return createPricing(pricingSchema.parse(JSON.parse(await readFile(path, 'utf8'))));
}
