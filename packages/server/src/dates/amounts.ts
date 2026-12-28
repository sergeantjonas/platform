import type { Words } from './words.ts';

const UNITS = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
  ['second', 1],
] as const;

/** Such as "2 h 10 min" or "40 s". Two units at most: after days, minutes say nothing. */
export function duration(milliseconds: number, words: Words): string {
  let left = Math.max(0, Math.floor(milliseconds / 1000));
  const first = UNITS.findIndex(([, size]) => left >= size);
  if (first === -1) return `0 ${words.units.second}`;
  return UNITS.slice(first, first + 2)
    .map(([unit, size]) => {
      const count = Math.floor(left / size);
      left -= count * size;
      return count > 0 ? `${count} ${words.units[unit]}` : '';
    })
    .filter((part) => part !== '')
    .join(' ');
}

const SIZES = ['B', 'kB', 'MB', 'GB', 'TB'];

/** Such as "98.7 kB" or "163 MB". A kB is 1000 bytes, as for a disk and on npm. */
export function size(bytes: number, words: Words): string {
  let value = bytes;
  let unit = 0;
  // By what it is once rounded, or the text could be "1000 kB".
  while (value >= 999.5 && unit < SIZES.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = unit > 0 && value < 99.95 ? 1 : 0;
  return `${value.toFixed(digits).replace('.', words.point)} ${SIZES[unit]}`;
}
