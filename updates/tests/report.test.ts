import { expect, test } from 'vitest';
import { nextBefore, reportOf } from '../lib/report.ts';

const run = {
  id: '52286276523',
  attempt: '1',
  url: 'https://github.com/me/platform/actions/runs/52286276523',
  planned: true,
};
const TUESDAY = new Date('2026-12-29T05:21:00+01:00');

test('a run with a job that failed is a failure that names it', () => {
  const jobs = {
    plan: { result: 'success' },
    node: { result: 'failure' },
    judge: { result: 'success' },
    renovate: { result: 'failure' },
  };
  expect(reportOf({ ...run, jobs }, TUESDAY)).toEqual({
    id: '52286276523/1',
    type: 'gg.vyoh.update-bot',
    subject: 'vyoh-updates',
    time: '2026-12-29T04:21:00.000Z',
    data: {
      outcome: 'failed',
      text: 'the jobs node and renovate failed',
      nextBefore: '2026-12-30T07:17:00.000Z',
      run: run.url,
    },
  });
});

test('a job that was left out, as on a Friday, is no failure', () => {
  const jobs = { plan: { result: 'success' }, renovate: { result: 'skipped' } };
  const { data } = reportOf({ ...run, jobs }, TUESDAY);
  expect(data).toMatchObject({ outcome: 'ok' });
  expect(data).not.toHaveProperty('text');
});

test('the run of yesterday, repeated early, does not count as that of today', () => {
  const jobs = { plan: { result: 'success' } };
  const early = new Date('2026-12-29T04:00:00+01:00');
  const { data } = reportOf({ ...run, attempt: '2', jobs }, early);
  expect(data.nextBefore).toBe('2026-12-29T07:17:00.000Z');
});

test.each([
  [
    'a planned run is that of today',
    '2026-12-29T05:21:00+01:00',
    true,
    '2026-12-30T08:17:00+01:00',
  ],
  [
    'also one that came before its time',
    '2026-12-29T02:00:00+01:00',
    true,
    '2026-12-30T08:17:00+01:00',
  ],
  ['one by hand before it is not', '2026-12-29T02:00:00+01:00', false, '2026-12-29T08:17:00+01:00'],
  [
    'one by hand later on is followed by tomorrow',
    '2026-12-29T11:00:00+01:00',
    false,
    '2026-12-30T08:17:00+01:00',
  ],
  ['after Friday comes Monday', '2027-01-01T05:21:00+01:00', true, '2027-01-04T08:17:00+01:00'],
  [
    'and so it does after a weekend by hand',
    '2027-01-03T12:00:00+01:00',
    false,
    '2027-01-04T08:17:00+01:00',
  ],
  [
    'in summer it is the clock of Brussels too',
    '2027-06-01T05:21:00+02:00',
    true,
    '2027-06-02T08:17:00+02:00',
  ],
  [
    'a weekend in which summer begins',
    '2027-03-26T05:21:00+01:00',
    true,
    '2027-03-29T08:17:00+02:00',
  ],
  ['a weekend in which it ends', '2027-10-29T05:21:00+02:00', true, '2027-11-01T08:17:00+01:00'],
])('%s', (_, now, planned, next) => {
  expect(nextBefore(new Date(now), planned)).toEqual(new Date(next));
});
