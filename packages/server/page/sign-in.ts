import type { StandardSchemaV1 } from '@standard-schema/spec';
import { useSyncExternalStore } from 'react';
import { ask, onSignedOut, Unreachable } from './ask.ts';

/** Who is signed in, as `@vyoh/server/sign-in` says it. */
export type User = {
  /** The same in every project, and it never changes. */
  id: string;
  /** To show. Two people can have the same. */
  name: string;
  role: 'owner' | 'user' | 'demo';
};

const KEY = 'place-before-sign-in';
/** A tab that comes to the front looks again, but not at every switch. */
const LOOK_AGAIN_MS = 10_000;
const TRY_AGAIN_MS = 5_000;
/** As long as a sign-in may take. */
const PLACE_LASTS_MS = 3_600_000;
/** How long the page may take to be as long as it was. */
const PLACE_WITHIN_MS = 5_000;

// One for the whole page, so each component shows the same person and one request does.
let known: User | null | undefined;
let lookedAt = 0;
let latest = 0;
let looking: Promise<void> | undefined;
let isStarted = false;
const listeners = new Set<() => void>();

/**
 * Who is signed in. `undefined` until the server has said it, and `null` for nobody. The
 * server decides what someone may do: this is only for what the page shows.
 */
export const useUser = (): User | null | undefined =>
  useSyncExternalStore(
    subscribe,
    () => known,
    () => undefined,
  );

/** Goes to the sign-in, and comes back to this page at the same place. */
export function signIn(): void {
  try {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ page: here(), top: window.scrollY, at: Date.now() }),
    );
  } catch {
    // A browser that blocks storage comes back at the top.
  }
  location.assign(`/auth/sign-in?to=${encodeURIComponent(here())}`);
}

/**
 * Signs out here and at Keycloak. `everywhere` is false when Keycloak did not hear of it:
 * the other projects are then still signed in, and the page has to say so.
 */
export async function signOut(): Promise<{ everywhere: boolean }> {
  const answer = await ask('/auth/sign-out', like<{ everywhere: boolean }>(isSignedOut), {
    method: 'POST',
  }).catch((error: unknown) => {
    // Only the answer can be lost, and then they are signed out.
    lookAnew();
    throw error;
  });
  // What was asked before this may not bring the person back.
  latest += 1;
  looking = undefined;
  show(null);
  return answer;
}

/** Lets a visitor look around for an hour, in a project that has a demo. */
export async function startDemo(): Promise<void> {
  await ask(
    '/auth/demo',
    like<undefined>((answer) => answer === undefined),
    { method: 'POST' },
  );
  await lookAnew();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!isStarted) start();
  return () => listeners.delete(listener);
}

function start(): void {
  isStarted = true;
  goBackToPlace();
  look();
  onSignedOut((askedAt) => {
    if (!known) return;
    // A look from before that can still say that they are in.
    if (lookedAt < askedAt) lookAnew();
    else look();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lookedAt > LOOK_AGAIN_MS) look();
  });
  // The browser can keep a page as it was, and show it again when someone goes back.
  window.addEventListener('pageshow', ({ persisted }) => {
    // Not one from back then, which will never have its answer.
    if (persisted) lookAnew();
  });
}

/** Several that ask at once, such as after a few answers with a 401, share one request. */
function look(): Promise<void> {
  looking ??= lookAnew();
  return looking;
}

function lookAnew(): Promise<void> {
  const mine = askWho().finally(() => {
    if (looking === mine) looking = undefined;
  });
  looking = mine;
  return mine;
}

async function askWho(): Promise<void> {
  lookedAt = Date.now();
  latest += 1;
  const mine = latest;
  try {
    const { user } = await ask('/auth/me', like<{ user: User | null }>(isMe));
    if (mine === latest) show(user);
  } catch (error) {
    // Who it was before is the best guess.
    if (mine !== latest || known !== undefined) return;
    if (error instanceof Unreachable) setTimeout(look, TRY_AGAIN_MS);
    // A server without sign-in, for which asking again does not help.
    else show(null);
  }
}

function show(user: User | null): void {
  // The same object for the same person, so nothing is drawn again for it.
  if (JSON.stringify(user) === JSON.stringify(known)) return;
  known = user;
  for (const listener of listeners) listener();
}

const here = (): string => `${location.pathname}${location.search}${location.hash}`;

/** Waits until the page is long enough, because most of it comes from the server. */
function goBackToPlace(): void {
  const place = takePlace();
  if (!place || place.page !== here()) return;
  const since = performance.now();
  // Whoever moves by themselves is not taken back.
  const moved = new AbortController();
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(event, () => moved.abort(), { passive: true, signal: moved.signal });
  }
  const step = () => {
    if (moved.signal.aborted) return;
    const longest = document.documentElement.scrollHeight - window.innerHeight;
    const isLate = performance.now() - since > PLACE_WITHIN_MS;
    if (longest < place.top && !isLate) {
      requestAnimationFrame(step);
      return;
    }
    window.scrollTo({ top: place.top, behavior: 'instant' });
    moved.abort();
  };
  requestAnimationFrame(step);
}

function takePlace(): { page: string; top: number } | undefined {
  try {
    const kept = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const place = kept ? JSON.parse(kept) : undefined;
    // They can have gone back without signing in.
    return place && Date.now() - place.at < PLACE_LASTS_MS ? place : undefined;
  } catch {
    return undefined;
  }
}

const isMe = (answer: unknown): boolean => {
  const { user } = Object(answer) as { user?: unknown };
  return user === null || typeof (Object(user) as Partial<User>).id === 'string';
};
const isSignedOut = (answer: unknown): boolean =>
  typeof (Object(answer) as { everywhere?: unknown }).everywhere === 'boolean';

/** A schema for `ask`, because this package has no library for them. */
const like = <Answer>(fits: (answer: unknown) => boolean): StandardSchemaV1<unknown, Answer> => ({
  '~standard': {
    version: 1,
    vendor: 'vyoh',
    validate: (answer) =>
      fits(answer) ? { value: answer as Answer } : { issues: [{ message: 'another answer' }] },
  },
});
