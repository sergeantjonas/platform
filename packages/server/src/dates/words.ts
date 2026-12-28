/** What a text says is how long ago. */
export type AgoUnit = 'minute' | 'hour' | 'day' | 'week' | 'year';

/**
 * The words of one language. They are ours, because every browser brings its own: for
 * British English, Node writes "3 Sept 2026", and Safari "3 Sep 2026".
 */
export type Words = {
  /** From January on. */
  months: readonly string[];
  /** From Sunday on. */
  weekdays: readonly string[];
  /** In the order of the language. The weekday and the year are not always asked for. */
  day: (parts: { weekday?: string; day: number; month: string; year?: number }) => string;
  now: string;
  ago: (count: number, unit: AgoUnit) => string;
  /** For a duration, such as "2 h 10 min". */
  units: { day: string; hour: string; minute: string; second: string };
  /** What stands between a whole and its parts, as in "1.2 GB". */
  point: string;
};

const inOrder: Words['day'] = ({ weekday, day, month, year }) =>
  [weekday, day, month, year].filter((part) => part !== undefined).join(' ');

export const en: Words = {
  months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'],
  weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  day: inOrder,
  now: 'just now',
  ago: (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'} ago`,
  units: { day: 'd', hour: 'h', minute: 'min', second: 's' },
  point: '.',
};

const DUTCH: Record<AgoUnit, [one: string, more: string]> = {
  minute: ['minuut', 'minuten'],
  hour: ['uur', 'uur'],
  day: ['dag', 'dagen'],
  week: ['week', 'weken'],
  year: ['jaar', 'jaar'],
};

export const nl: Words = {
  months: ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'],
  weekdays: ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'],
  day: inOrder,
  now: 'zonet',
  ago: (count, unit) => `${count} ${DUTCH[unit][count === 1 ? 0 : 1]} geleden`,
  units: { day: 'd', hour: 'u', minute: 'min', second: 's' },
  point: ',',
};
