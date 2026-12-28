import { join } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';
import * as built from '@vyoh/server/dates';
import { describe, expect, test, vi } from 'vitest';

const { dates, duration, en, nl, size, zoneOfVisitor } = built;
const brussels = dates('Europe/Brussels', en);
const inDutch = dates('Europe/Brussels', nl);
const newYork = dates('America/New_York', en);

test('a moment is written as it was in the zone', () => {
  const moment = '2026-09-03T17:56:00Z';
  expect(brussels.moment(moment)).toBe('3 Sept 2026, 19:56');
  expect(inDutch.moment(new Date(moment))).toBe('3 sep 2026, 19:56');
  expect(newYork.moment('2026-09-03T19:56:00.123456+02:00')).toBe('3 Sept 2026, 13:56');
  expect(brussels.time(moment)).toBe('19:56');
});

test('the day of a moment is the one of the zone', () => {
  expect(brussels.dayOf('2026-09-03T22:30:00Z')).toBe('2026-09-04');
  expect(newYork.dayOf('2026-09-03T22:30:00Z')).toBe('2026-09-03');
  // Midnight of New Year, which some engines call 24:00 of the day before.
  expect(brussels.moment('2026-12-31T23:00:00Z')).toBe('1 Jan 2027, 00:00');
});

test('the clock changes twice a year', () => {
  const at = ['2026-03-29T00:59:00Z', '2026-03-29T01:00:00Z'];
  expect(at.map(brussels.time)).toEqual(['01:59', '03:00']);
  const again = ['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z'];
  expect(again.map(brussels.time)).toEqual(['02:30', '02:30']);
});

test('a day is the same day in every zone', () => {
  for (const { day } of [brussels, newYork, dates('Pacific/Kiritimati', en)]) {
    expect(day('2026-12-28')).toBe('28 Dec 2026');
    expect(day('2026-12-28', { weekday: true, year: false })).toBe('Mon 28 Dec');
  }
  expect(inDutch.day('2026-03-01', { weekday: true })).toBe('zo 1 mrt 2026');
});

test('a day is no moment, and a moment no day', () => {
  for (const wrong of [
    '2026-12-28',
    '2026-12-28T10:00:00',
    '2026-12-28 10:00:00+00',
    '2026-02-31T10:00:00Z',
    '2026-12-28T10:00:60Z',
    '',
    'now',
  ]) {
    expect(() => brussels.moment(wrong)).toThrow('is not a moment with a zone');
    expect(() => brussels.ago(wrong, new Date())).toThrow(RangeError);
  }
  expect(() => brussels.moment(new Date('never'))).toThrow(RangeError);
  expect(() => brussels.ago(new Date(), new Date('never'))).toThrow(RangeError);
  expect(() => brussels.dayOf('9999-12-31T23:59:59Z')).toThrow('after the year 9999');
  for (const wrong of ['2026-12-28T10:00:00Z', '2026-02-31', '2026-13-01', '28-12-2026', '']) {
    expect(() => brussels.day(wrong)).toThrow('is not a day');
  }
});

test('a browser that does not know its zone is in UTC', () => {
  expect(zoneOfVisitor()).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone);
  const options = Intl.DateTimeFormat.prototype.resolvedOptions.call(new Intl.DateTimeFormat());
  const unknown = vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ ...options, timeZone: 'Etc/Unknown' });
  expect(zoneOfVisitor()).toBe('UTC');
  unknown.mockRestore();
});

test('how long ago has the largest unit that fits', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const said = (moment: string) => [brussels, inDutch].map(({ ago }) => ago(moment, now).text);
  expect(said('2026-12-28T11:59:01Z')).toEqual(['just now', 'zonet']);
  expect(said('2026-12-28T11:59:00Z')).toEqual(['1 minute ago', '1 minuut geleden']);
  expect(said('2026-12-28T10:00:00Z')).toEqual(['2 hours ago', '2 uur geleden']);
  expect(said('2026-12-27T11:00:00Z')).toEqual(['1 day ago', '1 dag geleden']);
  expect(said('2026-12-01T12:00:00Z')).toEqual(['3 weeks ago', '3 weken geleden']);
  expect(said('2023-12-01T12:00:00Z')).toEqual(['3 years ago', '3 jaar geleden']);
  // The clock of the server is ahead of this one.
  expect(said('2026-12-28T12:00:09Z')).toEqual(['just now', 'zonet']);
});

test('how long ago says when its text changes, and is never behind', () => {
  const since = Date.parse('2020-01-01T00:00:00Z');
  const at = (passed: number) => brussels.ago(new Date(since), new Date(since + passed));
  let texts = 0;
  let passed = 0;
  while (passed < 3 * 366 * 86_400_000) {
    const { text, changesIn } = at(passed);
    expect(at(passed + changesIn - 1).text).toBe(text);
    if (at(passed + changesIn).text !== text) texts += 1;
    passed += changesIn;
  }
  // 59 minutes, 23 hours, 6 days, 52 weeks and 3 years.
  expect(texts).toBe(143);
});

test('a duration has two units at most', () => {
  const seconds = [0, 0.9, 40, 60, 252, 3_600, 7_859, 90_000, 86_460, 400 * 86_400];
  expect(seconds.map((count) => duration(count * 1000, en))).toEqual([
    ...['0 s', '0 s', '40 s', '1 min', '4 min 12 s', '1 h', '2 h 10 min'],
    ...['1 d 1 h', '1 d', '400 d'],
  ]);
  expect(duration(7_859_000, nl)).toBe('2 u 10 min');
  expect(duration(-5, en)).toBe('0 s');
});

test('a size has the unit that it reads best in', () => {
  const bytes = [0, 812, 999, 1_000, 98_700, 99_960, 162_700_000, 999_600_000, 28e9, 5e15];
  expect(bytes.map((count) => size(count, en))).toEqual([
    ...['0 B', '812 B', '999 B', '1.0 kB', '98.7 kB', '100 kB'],
    ...['163 MB', '1.0 GB', '28.0 GB', '5000 TB'],
  ]);
  expect(size(1_234_567, nl)).toBe('1,2 MB');
});

describe('in the browser', () => {
  // Runs in the page, so it uses nothing from outside itself.
  function say({ dates, duration, en, nl, size }: typeof built) {
    const moments = [
      ...['2026-03-29T00:59:00Z', '2026-03-29T01:00:00Z', '2026-10-25T01:30:00Z'],
      ...['2026-12-31T23:00:00Z', '0099-01-01T12:00:00Z', '2026-09-03T19:56:00.123456+02:00'],
      ...Array.from({ length: 12 }, (_, month) => new Date(Date.UTC(2026, month, 3, 22, 30))),
    ];
    const refused = (attempt: () => string) => {
      try {
        return attempt();
      } catch (error) {
        return (error as Error).name;
      }
    };
    return [en, nl].flatMap((words) =>
      ['Europe/Brussels', 'America/New_York'].flatMap((zone) => {
        const { moment, dayOf, day, ago } = dates(zone, words);
        const now = new Date('2026-12-28T12:00:00Z');
        return [
          ...moments.flatMap((at) => [moment(at), dayOf(at), day(dayOf(at), { weekday: true })]),
          ...moments.map((at) => ago(at, now).text),
          ...['2026-02-31', '2026-12-28T10:00:00Z'].map((wrong) => refused(() => day(wrong))),
          ...[
            '2026-12-28',
            '2026-12-28T10:00:00',
            '2026-02-31T10:00:00Z',
            '2026-12-28T10:00:60Z',
          ].map((wrong) => refused(() => moment(wrong))),
          duration(7_859_000, words),
          size(1_234_567, words),
        ];
      }),
    );
  }

  // Set to another zone and language than the texts are for.
  test.concurrent.for(Object.entries({ chromium, firefox, webkit }))(
    'every text is the same as on the server, in %s',
    async ([, engine], { expect }) => {
      const browser = await engine.launch();
      try {
        const options = { timezoneId: 'Asia/Tokyo', locale: 'de-DE' };
        const page = await (await browser.newContext(options)).newPage();
        await page.route('**/*', (route) => {
          const { pathname } = new URL(route.request().url());
          if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '' });
          return route.fulfill({ path: join(import.meta.dirname, '../dist/dates', pathname) });
        });
        await page.goto('http://dates.test/');
        const said = await page.evaluate(`import('/index.js').then(${say})`);
        expect(said).toEqual(say(built));
      } finally {
        await browser.close();
      }
    },
  );
});
