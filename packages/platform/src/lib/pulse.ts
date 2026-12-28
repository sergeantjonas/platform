// How a fact is sent to pulse: by the deployer and the nightly backups on each server,
// by the drill on the laptop, and by the update bot on GitHub.
//
// The deployer has no packages in its image. So this file imports none.

const ANSWER_MS = 10_000;
const MOST_TEXT = 500;

/** The part of a CloudEvent that differs, as `contract.json` of pulse describes it. */
export type Fact = {
  id: string;
  type:
    | 'gg.vyoh.server'
    | 'gg.vyoh.container'
    | 'gg.vyoh.deploy'
    | 'gg.vyoh.restore'
    | 'gg.vyoh.backups'
    | 'gg.vyoh.drill'
    | 'gg.vyoh.update-bot'
    | 'gg.vyoh.way-out';
  subject: string;
  time: string;
  data: { outcome: 'ok' | 'failed'; text?: string; [more: string]: unknown };
};

export type Pulse = {
  /** Such as `https://pulse.vyoh.gg`. */
  address: string;
  /** Without spaces or line breaks: `fetch` would name the whole key in its error. */
  key: string;
  /** What pulse calls this sender. */
  source: string;
};

/** The messages of pulse that Discord did not take yet. */
export type Waiting = { since: number; count: number; titles: string[] };

export type Answer = {
  /** Why pulse will never take this fact. */
  refused?: string;
  /** When pulse last worked out what is wrong. */
  lastRoundAt?: number | undefined;
  /** Only for the deployer that watches pulse. */
  waiting?: Waiting | undefined;
};

/**
 * Sends one fact. Throws when a later try can work, also when pulse does not know the
 * key: its list can get that later.
 */
export async function send(
  { address, key, source }: Pulse,
  { data, ...fact }: Fact,
): Promise<Answer> {
  const text = data.text === undefined ? {} : { text: cut(data.text) };
  let status: number;
  let answer: string;
  try {
    const response = await fetch(`${address}/api/facts`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/cloudevents+json' },
      body: JSON.stringify({ specversion: '1.0', source, ...fact, data: { ...data, ...text } }),
      // Another address must not get the key.
      redirect: 'error',
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    status = response.status;
    answer = await response.text();
  } catch (error) {
    const { message, cause } = error as Error;
    throw new Error(`pulse gave no answer: ${cause instanceof Error ? cause.message : message}`);
  }
  const { duplicate, message, lastRoundAt, waiting } = parse(answer);
  if (status === 200 && typeof duplicate === 'boolean') {
    return { lastRoundAt: timeIn(lastRoundAt), waiting: waitingIn(waiting) };
  }
  const isFromPulse = typeof message === 'string';
  const why = `${status} ${isFromPulse ? message : 'without a reason'}`;
  // Something before pulse can say 400 too, and that knows nothing about the fact.
  if (status === 400 && isFromPulse) return { refused: why };
  throw new Error(`pulse does not take it: ${why}`);
}

/** Pulse refuses a longer one, and half an emoji too. */
export function cut(text: string): string {
  const whole = text.replaceAll('\0', '').toWellFormed().trim() || 'without a reason';
  if (whole.length <= MOST_TEXT) return whole;
  // Without the first half of what was cut in two.
  return `${whole.slice(0, MOST_TEXT - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

// `contract.json` of pulse has both. An answer in another form must not stop the reports.
function timeIn(value: unknown): number | undefined {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? undefined : time;
}

function waitingIn(value: unknown): Waiting | undefined {
  const { since, count, titles } = (value ?? {}) as Record<string, unknown>;
  const time = timeIn(since);
  if (time === undefined || typeof count !== 'number' || !Array.isArray(titles)) return undefined;
  return { since: time, count, titles: titles.map(String) };
}

type Said = Record<'duplicate' | 'message' | 'lastRoundAt' | 'waiting', unknown>;

function parse(text: string): Partial<Said> {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    // Of nginx, when no pulse is there.
    return {};
  }
}
