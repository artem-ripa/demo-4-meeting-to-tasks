import type { z } from 'zod';
import { AppError } from './errors.js';

/** Reports field paths only, because zod messages can echo values such as transcript text. */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new AppError('BAD_REQUEST', `Invalid fields: ${fields}`, 400);
}
