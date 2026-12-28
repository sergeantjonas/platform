import type { ComponentProps, CSSProperties } from 'react';

export type BarProps = Omit<ComponentProps<'span'>, 'children'> & {
  value: number;
  /** What the whole width stands for. */
  max: number;
  /** What it says to a screen reader, which passes over the bar without it. */
  label?: string | undefined;
};

/** Between nothing and everything, also for what cannot be divided. */
const share = (value: number, max: number) => (max > 0 ? Math.min(1, Math.max(0, value / max)) : 0);

/** How much of a whole is used. */
export function Bar({ value, max, label, className = '', style, ...props }: BarProps) {
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      {...props}
      className={`ui-bar ${className}`.trim()}
      style={{ ...style, '--share': share(value, max) } as CSSProperties}
    />
  );
}

export type BarOfRow = {
  /** What it is about, such as a day. */
  label: string;
  /** Without one there is no bar, as for a night without a backup. */
  value: number | null;
  /** The value in words, such as "38.2 MB". */
  text: string;
  /** Gives it a colour and a shape. What is wrong stands in `text`. */
  state?: 'warning' | 'danger' | undefined;
};

export type BarsProps = Omit<ComponentProps<'ul'>, 'aria-label' | 'children'> & {
  /** The name of the row, for a screen reader. */
  label: string;
  /** From left to right. None is below zero. */
  bars: readonly BarOfRow[];
};

/** With more of them, the words do not fit below each other on a phone. */
const MOST_WITH_WORDS = 8;

const SHAPES = { warning: 'M6 1 11.4 10.6H.6Z', danger: 'm2 2 8 8m0-8-8 8' };

/**
 * A row of bars, for a few values after each other. It is a list with its words in it, so
 * who does not see the bars reads the same.
 */
export function Bars({ label, bars, className = '', ...props }: BarsProps) {
  const highest = Math.max(0, ...bars.map(({ value }) => value ?? 0));
  const isLong = bars.length > MOST_WITH_WORDS;
  return (
    <ul
      // Safari takes the role away from a list without its dots.
      // biome-ignore lint/a11y/noRedundantRoles: see above.
      role="list"
      {...props}
      aria-label={label}
      className={`ui-bars ${isLong ? 'ui-bars-long' : ''} ${className}`.trim()}
    >
      {bars.map(({ label, value, text, state }, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two can have the same name, and none has a state of its own.
        <li key={i} className={isLong && value === highest ? 'ui-bars-most' : undefined}>
          <span className="ui-bars-label">{label}</span>{' '}
          <span className="ui-bars-room" title={isLong ? `${label}: ${text}` : undefined}>
            {state && (
              <svg viewBox="0 0 12 12" className={`ui-bars-${state}`} aria-hidden="true">
                <path d={SHAPES[state]} />
              </svg>
            )}
            <span className="ui-bars-text">{text}</span>
            {value !== null && (
              <span
                className={`ui-bars-bar ${state ? `ui-bars-${state}` : ''}`.trim()}
                style={{ '--share': share(value, highest) } as CSSProperties}
              />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
