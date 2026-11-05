import type { Participant } from '../schemas/extraction.js';
import { normalizeText } from './quotes.js';

export type OwnerResolution =
  | { status: 'matched'; name: string }
  | { status: 'none' }
  | { status: 'unknown' }
  | { status: 'ambiguous' };

export type OwnerResolver = (rawOwner: string | null) => OwnerResolution;

/** Builds a lookup from every normalized name and alias to the people who use it. */
export function createOwnerResolver(participants: readonly Participant[]): OwnerResolver {
  const lookup = new Map<string, Set<string>>();
  for (const participant of participants) {
    for (const form of [participant.name, ...participant.aliases]) {
      const key = normalizeText(form);
      const names = lookup.get(key) ?? new Set<string>();
      names.add(participant.name);
      lookup.set(key, names);
    }
  }

  return (rawOwner) => {
    if (rawOwner === null || rawOwner.trim() === '') return { status: 'none' };
    const names = lookup.get(normalizeText(rawOwner));
    if (!names) return { status: 'unknown' };
    if (names.size > 1) return { status: 'ambiguous' };
    return { status: 'matched', name: [...names][0] as string };
  };
}
