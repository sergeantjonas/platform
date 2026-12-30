import { read } from './run.ts';

const DAY = 24 * 60 * 60 * 1000;
/** Other tags are made by hand or by a test, which then needs them. */
const OF_A_COMMIT = /^[0-9a-f]{40}(-dirty)?$/;

const lines = (text: string) => text.split('\n').filter(Boolean);

/**
 * Whether an image got its last tag more than a day ago, from the JSON of Docker. An
 * engine that does not keep that time gives nothing or the year 1, and then nobody knows.
 */
export function isOld(lastTagTime: string, now: number): boolean {
  const time = Date.parse(lastTagTime.replaceAll('"', ''));
  return time > 0 && now - time > DAY;
}

/**
 * Removes the images of earlier commits, which every build adds one to. The day
 * is for whoever works on the same project at this moment. Never fails: an image
 * that stays now goes after a later build.
 */
export function removeOldImages(name: string, current: string, now = Date.now()): void {
  const listed = read('docker', ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', name]);
  const others = lines(listed ?? '').filter((tag) => {
    const [repository, version = ''] = tag.split(':');
    return repository === name && tag !== current && OF_A_COMMIT.test(version);
  });
  if (others.length === 0) return;

  // Not the time that it was made: a build from the cache keeps the one it had.
  const format = '{{json .Metadata.LastTagTime}} {{.Id}}';
  const inspected = read('docker', ['image', 'inspect', '--format', format, ...others]);
  const old = lines(inspected ?? '').flatMap((line, index) => {
    const [time = '', id = ''] = line.split(' ');
    return isOld(time, now) ? [{ tag: others[index] ?? '', id }] : [];
  });
  if (old.length === 0) return;

  // Docker only refuses to remove the last tag of an image that a container uses. Asked
  // for these images alone, because any other container can go at this moment.
  const ofThese = [...new Set(old.map(({ id }) => id))].flatMap((id) => [
    '--filter',
    `ancestor=${id}`,
  ]);
  const containers = read('docker', ['ps', '--all', '--quiet', ...ofThese]);
  if (containers === undefined) return;
  const inspect = ['container', 'inspect', '--format', '{{.Image}}'];
  const used = containers === '' ? '' : read('docker', [...inspect, ...lines(containers)]);
  if (used === undefined) return;
  const inUse = new Set(lines(used));
  const unused = old.filter(({ id }) => !inUse.has(id)).map(({ tag }) => tag);
  if (unused.length === 0) return;
  if (read('docker', ['image', 'rm', ...unused]) !== undefined) {
    console.log(`Removed ${unused.length} of ${name} from before the last 24 hours`);
  }
}
