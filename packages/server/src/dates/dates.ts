import type { AgoUnit, Words } from './words.ts';

/** A time with its zone, such as `2026-12-28T17:05:00Z`. */
export type Moment = string | Date;
/** A day without a time, such as `2026-12-28`. It is the same day everywhere. */
export type Day = string;
/** What `ago` says, and after how many milliseconds that is another text. */
export type Ago = { text: string; changesIn: number };

const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

const DAY_MS = 86_400_000;
// The largest first.
const STEPS: readonly [AgoUnit, number][] = [
  ['year', 365.25 * DAY_MS],
  ['week', 7 * DAY_MS],
  ['day', DAY_MS],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/**
 * Writes days and times as they are in one zone. Both the zone and the words have to be
 * given, because a server and a browser would each fill in their own.
 */
export function dates(zone: string, words: Words) {
  // Says only which day and minute it is there. The words and their order are ours.
  const clock = new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: zone,
  });
  function read(moment: Moment) {
    const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
    for (const { type, value } of clock.formatToParts(dateOf(moment))) parts[type] = value;
    const { year = '', month, day, hour, minute } = parts;
    if (year.length > 4) throw new RangeError('A moment after the year 9999 cannot be written.');
    return { day: `${year.padStart(4, '0')}-${month}-${day}`, time: `${hour}:${minute}` };
  }

  /** Such as "28 Dec 2026", and "Mon 28 Dec" with `{ weekday: true, year: false }`. */
  function day(value: Day, { weekday = false, year = true } = {}): string {
    if (!isDay(value)) throw new RangeError(`"${value}" is not a day, such as 2026-12-28.`);
    const date = new Date(`${value}T00:00:00Z`);
    return words.day({
      ...(weekday && { weekday: words.weekdays[date.getUTCDay()] ?? '' }),
      day: date.getUTCDate(),
      month: words.months[date.getUTCMonth()] ?? '',
      ...(year && { year: date.getUTCFullYear() }),
    });
  }

  return {
    day,
    /** Such as "19:56". */
    time: (moment: Moment): string => read(moment).time,
    /** Such as "3 Sept 2026, 19:56". */
    moment(moment: Moment): string {
      const at = read(moment);
      return `${day(at.day)}, ${at.time}`;
    },
    /** Which day it is there at that moment. */
    dayOf: (moment: Moment): Day => read(moment).day,
    /**
     * How long ago it was, such as "2 hours ago", and after how many milliseconds that is
     * another text. That is a day at most, because no timer of a browser waits for months.
     */
    ago(moment: Moment, now: Date): Ago {
      // The clock of the visitor can be behind that of the server.
      const passed = Math.max(0, dateOf(now).getTime() - dateOf(moment).getTime());
      const [unit, size] = STEPS.find(([, step]) => passed >= step) ?? ['minute', 60_000];
      const count = Math.floor(passed / size);
      // The next unit can begin before this one is full: a year is 52 weeks and a day.
      const steps = STEPS.map(([, step]) => step - passed).filter((left) => left > 0);
      return {
        text: count === 0 ? words.now : words.ago(count, unit),
        changesIn: Math.min(size - (passed % size), ...steps, DAY_MS),
      };
    },
  };
}

/** The zone that the browser is set to, or UTC when it does not know its own. */
export function zoneOfVisitor(): string {
  try {
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    // Some give a name here that they then refuse, such as "Etc/Unknown".
    return new Intl.DateTimeFormat('en-GB', { timeZone }).resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

/** Some browsers read 31 February as 3 March, and others not at all. */
function isDay(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Refuses a day, which would be midnight in London and so the day before in New York. */
function dateOf(moment: Moment): Date {
  if (typeof moment === 'string' && !(MOMENT.test(moment) && isDay(moment.slice(0, 10)))) {
    throw new RangeError(`"${moment}" is not a moment with a zone, such as 2026-12-28T17:05:00Z.`);
  }
  const date = new Date(moment);
  if (Number.isNaN(date.getTime())) throw new RangeError(`"${moment}" is not a moment.`);
  return date;
}
