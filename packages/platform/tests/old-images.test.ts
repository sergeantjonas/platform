import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, onTestFinished, test } from 'vitest';
import { isOld, removeOldImages } from '../src/lib/old-images.ts';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const docker = (args: string[], input = '') =>
  execFileSync('docker', args, { encoding: 'utf8', input, stdio: 'pipe' }).trim();
const commit = (digit: string) => digit.repeat(40);

test('removes the images of earlier commits after a day, and nothing else', {
  timeout: MINUTE,
}, () => {
  const name = `platform-test-${randomUUID().slice(0, 8)}`;
  const other = `${name}-other`;
  const container = `${name}-stopped`;
  const tagsOf = (repository: string) =>
    docker(['image', 'ls', '--format', '{{.Tag}}', repository]).split('\n').filter(Boolean).sort();
  onTestFinished(() => {
    docker(['rm', '--force', container]);
    const all = [name, other].flatMap((one) => tagsOf(one).map((tag) => `${one}:${tag}`));
    if (all.length > 0) docker(['image', 'rm', ...all]);
  });
  const build = (...tags: string[]) =>
    docker(
      ['build', '--quiet', ...tags.flatMap((tag) => ['--tag', tag]), '-'],
      `FROM scratch\nLABEL of="${tags[0]}"\n`,
    );
  build(`${name}:${commit('a')}`);
  build(`${name}:${commit('b')}-dirty`);
  // Two tags of one image. Docker itself would give up one of them.
  build(`${name}:${commit('c')}`, `${name}:${commit('d')}`);
  docker(['create', '--name', container, `${name}:${commit('c')}`, 'never-started']);
  build(`${name}:previous`);
  build(`${name}:${commit('e')}`);
  build(`${other}:${commit('a')}`);
  const before = tagsOf(name);
  expect(before).toHaveLength(6);

  const current = `${name}:${commit('e')}`;
  removeOldImages(name, current, Date.now() + 23 * HOUR);
  expect(tagsOf(name)).toEqual(before);
  removeOldImages(name, current, Date.now() + 25 * HOUR);
  expect(tagsOf(name)).toEqual([commit('c'), commit('d'), commit('e'), 'previous']);
  expect(tagsOf(other)).toEqual([commit('a')]);
});

test.each(['null', '""', '"0001-01-01T00:00:00Z"', '<no value>'])(
  'takes an image for new when Docker says %s of its last tag',
  (time) => {
    expect(isOld(time, Date.now())).toBe(false);
  },
);
