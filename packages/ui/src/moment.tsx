import {
  type ComponentProps,
  createContext,
  type MouseEvent,
  useContext,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
} from 'react';

/** `null` is now, so no moment is chosen. */
type Step = number | null;

/** Outside React, so that only what shows the moment draws again, and no graph. */
class Shared {
  /** Where someone points, or else what is kept. */
  shown: Step = null;
  kept: Step = null;
  readonly count: number;
  readonly #listeners = new Set<() => void>();

  constructor(count: number) {
    this.count = count;
  }

  listen = (changed: () => void) => {
    this.#listeners.add(changed);
    return () => {
      this.#listeners.delete(changed);
    };
  };

  show = (step: Step) => this.#set(this.#inside(step), this.kept);
  showKept = () => this.#set(this.kept, this.kept);
  keep = (step: Step) => this.#set(this.#inside(step), this.#inside(step));

  /** The graphs went on by so many steps, so the same time has another number. */
  goOn(steps: number): void {
    const later = (step: Step) => (step === null || step < steps ? null : step - steps);
    const kept = this.#inside(later(this.kept));
    // Where someone points, the place stays the same and not the time.
    this.#set(this.shown === this.kept ? kept : this.shown, kept);
  }

  /** Behind the last value it is now. */
  #inside(step: Step): Step {
    return step === null || step >= this.count ? null : Math.max(0, Math.floor(step));
  }

  #set(shown: Step, kept: Step): void {
    if (shown === this.shown && kept === this.kept) return;
    this.shown = shown;
    this.kept = kept;
    for (const changed of this.#listeners) changed();
  }
}

const SharedMoment = createContext<Shared | null>(null);

function useShared(): Shared {
  const shared = useContext(SharedMoment);
  if (!shared) throw new Error('This has to stand in <Moments>.');
  return shared;
}

export type MomentsProps = ComponentProps<'div'> & {
  /** How many values each graph in it has. With another number, nothing is chosen any more. */
  count: number;
  /** The same as `after` of the graphs in it. */
  after?: number | undefined;
  /**
   * The number of the first step, counted from anywhere, such as its time divided by the
   * length of a step. With it, a kept moment stays the same time when new values come in. A part of a step does
   * not count.
   */
  start?: number | undefined;
};

/** In pixels. */
const MOST_OF_A_TAP = 10;

/** A click on a graph in one of these already does something else, such as opening a row. */
const PRESSED = 'summary, a, button, label';

/**
 * All graphs in it show the same moment, except those that are `apart`. Pointing at one is a
 * look in passing, and a click or a finger keeps the moment. The line on the graphs is one
 * CSS variable, so no graph is drawn again.
 */
export function Moments({
  count,
  after = 0,
  start = 0,
  children,
  className = '',
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerLeave,
  onClick,
  ...props
}: MomentsProps) {
  const root = useRef<HTMLDivElement>(null);
  const shared = useMemo(() => new Shared(count), [count]);

  useLayoutEffect(() => {
    const frame = root.current;
    if (!frame) return;
    const put = () => {
      const { shown } = shared;
      frame.toggleAttribute('data-ui-moment', shown !== null);
      if (shown === null) return;
      frame.style.setProperty('--ui-moment', `${((shown + 0.5) / (count + after)) * 100}%`);
    };
    put();
    return shared.listen(put);
  }, [shared, count, after]);

  // Whole steps only, so that a start that grows by a part of one is not lost.
  const first = Math.floor(start);
  const before = useRef({ shared, first });
  useLayoutEffect(() => {
    // Another one has nothing chosen yet.
    if (before.current.shared === shared) shared.goOn(first - before.current.first);
    before.current = { shared, first };
  }, [shared, first]);

  /** Where the first finger or a pen went down, and whether it went sideways since. */
  const press = useRef({ from: 0, moved: false });
  /** `undefined` beside a graph. */
  const stepAt = ({ target, clientX }: MouseEvent) => {
    const graph = (target as Element).closest('.ui-lines:not(.ui-lines-apart)');
    if (!graph) return undefined;
    const { left, width } = graph.getBoundingClientRect();
    return ((clientX - left) / width) * (count + after);
  };
  const keep = (event: MouseEvent) => {
    if (event.defaultPrevented || (event.target as Element).closest(PRESSED)) return;
    const step = stepAt(event);
    if (step !== undefined) shared.keep(step);
  };

  return (
    <SharedMoment value={shared}>
      {/* biome-ignore lint/a11y: the slider does the same for the keyboard. */}
      <div
        {...props}
        ref={root}
        className={`ui-moments ${className}`.trim()}
        onPointerDown={(event) => {
          onPointerDown?.(event);
          // With a second finger it is about the page, such as making it larger.
          press.current = { from: event.isPrimary ? event.clientX : Number.NaN, moved: false };
        }}
        onPointerMove={(event) => {
          onPointerMove?.(event);
          if (Math.abs(event.clientX - press.current.from) > MOST_OF_A_TAP)
            press.current.moved = true;
          const step = stepAt(event);
          if (step === undefined) shared.showKept();
          else shared.show(step);
        }}
        onPointerUp={(event) => {
          onPointerUp?.(event);
          // A finger that moved gives no click, and one that taps does.
          if (event.pointerType !== 'mouse' && press.current.moved) keep(event);
        }}
        onPointerLeave={(event) => {
          onPointerLeave?.(event);
          shared.showKept();
        }}
        onClick={(event) => {
          onClick?.(event);
          keep(event);
        }}
      >
        {children}
      </div>
    </SharedMoment>
  );
}

/** The step that the graphs show, or `null` for now. Only what calls it draws again. */
export function useMoment(): number | null {
  const shared = useShared();
  return useSyncExternalStore(
    shared.listen,
    () => shared.shown,
    () => null,
  );
}

/** The step that someone chose to keep, and what changes it: `keep(null)` goes back to now. */
export function useKeptMoment(): [kept: number | null, keep: (step: number | null) => void] {
  const shared = useShared();
  const kept = useSyncExternalStore(
    shared.listen,
    () => shared.kept,
    () => null,
  );
  return [kept, shared.keep];
}

export type MomentSliderProps = Omit<
  ComponentProps<'input'>,
  'type' | 'value' | 'defaultValue' | 'min' | 'max' | 'step' | 'aria-valuetext'
> & {
  /** The moment in words, such as "Tue 29 Dec, 03:10 to 03:20". `null` is now. */
  say: (step: number | null) => string;
};

/** Chooses the moment with the keyboard or a finger. Its last place is now. */
export function MomentSlider({ say, className = '', onChange, ...props }: MomentSliderProps) {
  const { count, keep } = useShared();
  const shown = useMoment();
  const [, drawAgain] = useReducer((times: number) => times + 1, 0);
  return (
    <input
      {...props}
      type="range"
      min={0}
      max={count}
      value={shown ?? count}
      aria-valuetext={say(shown)}
      onChange={(event) => {
        onChange?.(event);
        keep(event.currentTarget.valueAsNumber);
        // React listens to the moment only some time after it drew the slider. Until then
        // nothing else draws it again, and React would put its old value back.
        drawAgain();
      }}
      className={`ui-moment ${className}`.trim()}
    />
  );
}
