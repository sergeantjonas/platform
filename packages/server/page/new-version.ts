import { hearAnswers } from './ask.ts';

// The deployer can go back to the version before for a minute, and this is a little more.
const WAIT_MS = 75_000;
/** How long a page that asks nothing trusts what it heard last. */
const LOOK_AGAIN_MS = 5 * 60_000;

/**
 * Calls `show` when the server has another page than the one that is open, and never
 * reloads by itself. `show` says when its message is gone, however that went. Until then
 * there is no second one, and after that none for the versions that came by.
 */
export function onNewVersion(show: (gone: () => void) => void): void {
  const known = new Set<string>();
  let isOpen = false;
  let own: string | undefined;
  let waitingFor: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let heardAt = Date.now();

  const hear = (answer: Response): void => {
    const version = versionIn(answer);
    if (!version) return;
    heardAt = Date.now();
    own ??= versionOfPage();
    if (!own || version === waitingFor) return;
    // Also when it went back to the page that is open: what comes next is new again.
    clearTimeout(timer);
    timer = undefined;
    waitingFor = undefined;
    if (version === own || known.has(version)) return;
    if (isOpen) known.add(version);
    else wait(version);
  };

  const wait = (version: string): void => {
    waitingFor = version;
    const mine = setTimeout(async () => {
      const answer = await look();
      // Something else can have come during the question.
      if (timer !== mine) return;
      // A laptop that wakes up often has no network yet, and a server can be restarting.
      if (!answer || answer.status >= 500) return wait(version);
      waitingFor = undefined;
      // It went back, or the next one has its own first minute.
      if (versionIn(answer) !== version) return hear(answer);
      known.add(version);
      isOpen = true;
      show(() => {
        isOpen = false;
      });
    }, WAIT_MS);
    timer = mine;
  };

  hearAnswers(hear);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || Date.now() - heardAt < LOOK_AGAIN_MS) return;
    heardAt = Date.now();
    const answer = await look();
    if (answer) hear(answer);
  });
}

/** Nothing without a server, and nothing useful from a sign-in that stands in front of it. */
const look = (): Promise<Response | undefined> =>
  fetch('/health', {
    cache: 'no-store',
    // The page of a sign-in is on another site, and asking for it can begin a sign-in.
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined);

/** The page itself came with the same header. */
function versionOfPage(): string | undefined {
  const [page] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return page?.serverTiming?.find(({ name }) => name === 'page')?.description;
}

const versionIn = ({ headers }: Response): string | undefined =>
  /\bpage;desc="(\w+)"/.exec(headers.get('server-timing') ?? '')?.[1];
