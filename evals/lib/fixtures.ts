import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const meetingSchema = z.object({
  id: z.string(),
  title: z.string(),
  date: z.iso.date(),
  language: z.enum(['uk', 'en']),
  categories: z.array(z.string()).min(1),
  segments: z
    .array(
      z.object({
        start: z.number(),
        end: z.number(),
        // Kept for demo audio voices. Never sent to the model, because STT does not provide it.
        speaker: z.string(),
        text: z.string().min(1),
      }),
    )
    .min(1),
});

const expectedSchema = z.object({
  tasks: z.array(
    z.object({
      title: z.string().min(1),
      owner: z.string().nullable(),
      dueDate: z.iso.date().nullable(),
    }),
  ),
  note: z.string().optional(),
});

export type FixtureMeeting = z.infer<typeof meetingSchema>;
export type ExpectedTask = z.infer<typeof expectedSchema>['tasks'][number];

export interface Fixture {
  meeting: FixtureMeeting;
  expected: ExpectedTask[];
}

export function loadFixtures(directory: string): Fixture[] {
  const names = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  return names.map((name) => {
    const read = (file: string): unknown =>
      JSON.parse(readFileSync(join(directory, name, file), 'utf8'));
    return {
      meeting: meetingSchema.parse(read('meeting.json')),
      expected: expectedSchema.parse(read('expected.json')).tasks,
    };
  });
}

/** Removes speaker labels, leaving exactly what the extraction receives from STT in production. */
export function toTranscript(meeting: FixtureMeeting) {
  const segments = meeting.segments.map(({ start, end, text }) => ({ start, end, text }));
  return { text: segments.map((segment) => segment.text).join(' '), segments };
}
