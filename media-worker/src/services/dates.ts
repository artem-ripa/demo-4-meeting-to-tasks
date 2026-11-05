const MS_PER_DAY = 86_400_000;
const CALENDAR_DAYS = 21;

export interface MeetingDay {
  isoDate: string;
  weekday: string;
}

const pad = (value: number) => String(value).padStart(2, '0');

function toIsoDateInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
  return parts;
}

function weekdayOf(isoDate: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(`${isoDate}T00:00:00Z`),
  );
}

function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

/** A date-only value is already the local calendar day; a datetime is converted to the zone. */
export function meetingDayFrom(meetingDate: string, timeZone: string): MeetingDay {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(meetingDate)
    ? meetingDate
    : toIsoDateInZone(new Date(meetingDate), timeZone);
  return { isoDate, weekday: weekdayOf(isoDate) };
}

/** Giving the model a calendar avoids weekday arithmetic errors, the usual cause of wrong dates. */
export function buildCalendar(day: MeetingDay): string {
  return Array.from({ length: CALENDAR_DAYS }, (_, offset) => {
    const isoDate = addDays(day.isoDate, offset);
    return `${isoDate} ${weekdayOf(isoDate)}`;
  }).join('\n');
}

function parseCalendarDate(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  const isReal =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isReal ? `${match[1]}-${pad(month)}-${pad(day)}` : null;
}

function oneYearAfter(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * Accepts a due date only if it is a real calendar date, not before the meeting and within
 * a year after it. Returns the normalized YYYY-MM-DD, or null when it fails any check.
 */
export function validateDueDate(value: string, meetingIsoDate: string): string | null {
  const normalized = parseCalendarDate(value);
  if (!normalized) return null;
  return normalized >= meetingIsoDate && normalized <= oneYearAfter(meetingIsoDate)
    ? normalized
    : null;
}
