import { z } from 'zod';

export const transcriptSegmentSchema = z.object({
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  text: z.string(),
});

export const transcriptSchema = z.object({
  text: z.string(),
  language: z.string().nullable(),
  durationSeconds: z.number().nonnegative(),
  segments: z.array(transcriptSegmentSchema),
});

export type TranscriptSegment = z.infer<typeof transcriptSegmentSchema>;
export type Transcript = z.infer<typeof transcriptSchema>;
