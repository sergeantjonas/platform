import type { Waiting } from '../../../packages/platform/src/lib/pulse.ts';

/** Discord takes 2000, and the other lines need some of that. */
const MOST_IN_LIST = 1_500;
const MOST_REASON = 200;

const format = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Brussels',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function inBrussels(time: number) {
  const parts = new Map(format.formatToParts(time).map(({ type, value }) => [type, value]));
  const day = `${parts.get('day')} ${parts.get('month')}`;
  const clock = `${parts.get('hour')}:${parts.get('minute')}`;
  return { day, date: `${day} ${parts.get('year')}`, hour: Number(parts.get('hour')), clock };
}

/** Such as "14:03", and "26 Dec 14:03" for another day. */
function showTime(time: number, now: number): string {
  const { day, date, clock } = inBrussels(time);
  return date === inBrussels(now).date ? clock : `${day} ${clock}`;
}

/** Such as "2 h 10 min", and "3 d 4 h" after a day. */
export function showDuration(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  const parts: [number, string][] = [
    [Math.floor(minutes / 1440), 'd'],
    [Math.floor(minutes / 60) % 24, 'h'],
    [minutes % 60, 'min'],
  ];
  // Minutes say nothing any more after a day.
  return parts
    .slice(0, minutes < 1440 ? 3 : 2)
    .filter(([count]) => count > 0)
    .map(([count, unit]) => `${count} ${unit}`)
    .join(' ');
}

export const TITLES = {
  silent: 'Pulse is silent',
  blocked: 'The messages of pulse do not reach Discord',
};

export type Kind = keyof typeof TITLES;

/** What is so once it is over. Pulse is also silent when it answers without doing its rounds. */
const ENDS: Record<Kind, string> = {
  silent: 'Pulse works again',
  blocked: 'The messages of pulse reach Discord again',
};

export function aboutSilence(since: number, reason: string, now: number): string {
  // Whoever answers in the place of pulse can write anything in it.
  const shown = reason.replace(/\s+/g, ' ').replaceAll('`', "'").slice(0, MOST_REASON);
  return `${TITLES.silent}
No good answer since ${showTime(since, now)}, and nobody else tells what goes wrong now.
Reason: \`${shown}\`
First: \`docker logs --tail 50 pulse-app-1\` on vyoh-argus, if that server answers`;
}

/** Pulse made the titles ready for Discord already. */
export function aboutWaiting({ since, count, titles }: Waiting, now: number): string {
  let left = MOST_IN_LIST;
  const shown = titles.filter((title) => {
    left -= title.length + 3;
    return left >= 0;
  });
  const items = shown.map((title) => `- ${title}`);
  if (count > shown.length) items.push(`- and ${count - shown.length} more`);
  return `${TITLES.blocked}
Since ${showTime(since, now)} these wait:
${items.join('\n')}
First: \`docker logs pulse-app-1 2>&1 | grep Discord\` on vyoh-argus`;
}

export const aboutEnd = (kind: Kind, since: number, now: number): string =>
  `${ENDS[kind]}, after ${showDuration(now - since)}`;
