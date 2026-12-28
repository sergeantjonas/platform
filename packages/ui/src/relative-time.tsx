import { type ComponentProps, useCallback, useId, useSyncExternalStore } from 'react';

export type RelativeTimeProps = Omit<ComponentProps<'time'>, 'children' | 'dateTime'> & {
  /** The moment, such as `2026-12-28T17:05:00Z`. */
  at: string | Date;
  /** What it says, and after how many milliseconds that is another text. */
  ago: (at: string | Date, now: Date) => { text: string; changesIn: number };
};

/**
 * No timer goes on while a computer sleeps, and not every browser says when it wakes up. So
 * a text is never wrong for longer than this. Looking draws nothing when it is the same.
 */
const LONGEST_MS = 60_000;
/** For an `ago` of the app that says 0 or no number, which would go on without a pause. */
const SHORTEST_MS = 50;

/** How long ago something was. It stays true while the page is open. */
export function RelativeTime({ at, ago, id: given, ...props }: RelativeTimeProps) {
  const own = useId();
  const id = given ?? own;
  // The same for a `Date` that is made again at each draw.
  const iso = typeof at === 'string' ? at : at.toISOString();
  const listen = useCallback(
    (changed: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = () => {
        clearTimeout(timer);
        if (document.hidden) return;
        const { changesIn } = ago(iso, new Date());
        timer = setTimeout(look, Math.min(Math.max(changesIn || 0, SHORTEST_MS), LONGEST_MS));
      };
      const look = () => {
        changed();
        wait();
      };
      wait();
      document.addEventListener('visibilitychange', look);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', look);
      };
    },
    [iso, ago],
  );
  const read = () => ago(iso, new Date()).text;
  const text = useSyncExternalStore(listen, read, () => {
    // Taking over a page repeats what the server wrote a moment ago. React then looks again.
    const served = typeof document === 'undefined' ? null : document.getElementById(id);
    return served?.textContent ?? read();
  });
  return (
    <time {...props} id={id} dateTime={iso}>
      {text}
    </time>
  );
}
