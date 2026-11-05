import { z } from 'zod';
import { transcriptSchema } from './transcript.js';

/**
 * What the LLM must return. This schema is the single source of truth: the JSON Schema
 * sent to providers is generated from it. Range and format rules are enforced after
 * parsing, because structured-output APIs support only a subset of JSON Schema keywords.
 */
export const llmActionItemSchema = z.object({
  title: z.string(),
  description: z.string(),
  owner: z.string().nullable(),
  ownerConfidence: z.number(),
  dueDate: z.string().nullable(),
  priority: z.enum(['low', 'medium', 'high']),
  sourceQuote: z.string(),
  timestamp: z.number().nullable(),
});

export const llmExtractionSchema = z.object({
  summary: z.string(),
  decisions: z.array(z.string()),
  actionItems: z.array(llmActionItemSchema),
  openQuestions: z.array(z.string()),
  risks: z.array(z.string()),
});

export type LlmActionItem = z.infer<typeof llmActionItemSchema>;
export type LlmExtraction = z.infer<typeof llmExtractionSchema>;

export type JsonSchema = Record<string, unknown>;

export function llmExtractionJsonSchema(): JsonSchema {
  const schema: JsonSchema = z.toJSONSchema(llmExtractionSchema, { io: 'output' });
  delete schema.$schema;
  return schema;
}

export const REVIEW_REASONS = [
  'owner_unknown',
  'owner_ambiguous',
  'owner_low_confidence',
  'due_date_invalid',
  'quote_not_found',
] as const;

export type ReviewReason = (typeof REVIEW_REASONS)[number];

export const actionItemSchema = llmActionItemSchema.extend({
  needsReview: z.boolean(),
  reviewReasons: z.array(z.enum(REVIEW_REASONS)),
});

export const extractionSchema = llmExtractionSchema.extend({
  actionItems: z.array(actionItemSchema),
});

export type ActionItem = z.infer<typeof actionItemSchema>;
export type Extraction = z.infer<typeof extractionSchema>;

export const participantSchema = z.object({
  name: z.string().min(1),
  aliases: z.array(z.string().min(1)).default([]),
});

export type Participant = z.infer<typeof participantSchema>;

export const extractRequestSchema = z.object({
  transcript: transcriptSchema.pick({ text: true, segments: true }),
  meeting: z.object({
    title: z.string().default(''),
    date: z.iso.datetime({ offset: true }).or(z.iso.date()),
  }),
  participants: z.array(participantSchema).default([]),
});

export type ExtractRequest = z.infer<typeof extractRequestSchema>;
