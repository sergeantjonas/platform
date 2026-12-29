import { type ComponentProps, memo } from 'react';

/** One for each step of time, and `null` where nothing was measured. */
export type Values = readonly (number | null)[];

export type Line = {
  values: Values;
  /** The highest within each step, drawn as a pale part above the line. */
  highest?: Values | undefined;
};
/** A mouse gets the name at the end of the line. */
export type NamedLine = Line & { name: string };

type State = 'warning' | 'danger';

export type LinesProps = Omit<ComponentProps<'div'>, 'role' | 'aria-label' | 'children'> & {
  /** What a screen reader says in place of the graph: what it is, its last value, what stands out. */
  label: string;
  /** Two at most, because not everyone can tell a third colour apart. Both are equally long. */
  lines: readonly [Line] | readonly [NamedLine, NamedLine];
  /** What the whole height stands for: the real limit, where there is one. */
  max: number;
  limit?: { value: number; text: string } | undefined;
  /**
   * What happened at one moment. Moments are counted in steps from the beginning of the first
   * one, so 2.5 is in the middle of the third. One that is newer than the graph stands at its edge.
   */
  marks?: readonly { at: number; text: string; state?: State | undefined }[] | undefined;
  /** What lasted, such as an outage. Where one is, a missing value is no gap. */
  spans?: readonly { from: number; until: number; text: string }[] | undefined;
  /** The first step that can have a value. Before it there is no gap. */
  first?: number | undefined;
  /** How many steps the graph goes on after the last value, for what just happened or is to come. */
  after?: number | undefined;
  /** How the first line goes on after its last value: to the value `to`, at the moment `at`. */
  ahead?: { at: number; to: number; state?: State | undefined } | undefined;
  /** It has days of its own, so the moment that other graphs share is not for it. */
  apart?: boolean | undefined;
};

/** The height of the drawing, before CSS stretches it. */
const HIGH = 100;

/** From the top. One decimal is a tenth of a percent of the height, so less than a pixel. */
function heightOf(value: number, max: number): number {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return Math.round((1 - share) * HIGH * 10) / 10;
}

/** A value covers its step, and is drawn in the middle of it. */
const middleOf = (step: number) => step + 0.5;

/** The first and the last step of each stretch without a gap. */
function stretches(values: Values): [first: number, last: number][] {
  const all: [number, number][] = [];
  let first = -1;
  for (let i = 0; i <= values.length; i++) {
    const isThere = (values[i] ?? null) !== null;
    if (isThere && first < 0) first = i;
    if (!isThere && first >= 0) {
      all.push([first, i - 1]);
      first = -1;
    }
  }
  return all;
}

function draw({ values, highest }: Line, max: number) {
  let line = '';
  let wash = '';
  let high = '';
  for (const [first, last] of stretches(values)) {
    const points: string[] = [];
    const above: string[] = [];
    for (let i = first; i <= last; i++) {
      const value = values[i] ?? 0;
      points.push(`${middleOf(i)} ${heightOf(value, max)}`);
      if (highest) above.push(`${middleOf(i)} ${heightOf(highest[i] ?? value, max)}`);
    }
    const path = `M${points.join('L')}`;
    // One point has no length, and the round end of the line makes it a dot.
    line += first === last ? `${path}h0` : path;
    wash += `${path}L${middleOf(last)} ${HIGH}L${middleOf(first)} ${HIGH}Z`;
    if (highest) high += `M${above.join('L')}L${points.reverse().join('L')}Z`;
  }
  return { line, wash, high };
}

/** Where nothing was measured, though it could have been. */
function gapsIn(lines: LinesProps['lines'], first: number, spans: LinesProps['spans'] = []) {
  const isGap = lines[0].values.map((_, i) => {
    const isEmpty = i >= first && lines.every(({ values }) => (values[i] ?? null) === null);
    return isEmpty && !spans.some(({ from, until }) => from < i + 1 && until > i) ? 1 : null;
  });
  return stretches(isGap);
}

const percent = (share: number) => `${share * 100}%`;
const stateClass = (state: State | undefined) => (state ? ` ui-lines-${state}` : '');

/**
 * One or two lines over time. They are drawn in steps and stretched by CSS, so nothing is
 * measured, and another width draws nothing again. It draws again only for other values, so
 * give it the same lists each time.
 */
export const Lines = memo(function Lines({
  label,
  lines,
  max,
  limit,
  marks,
  spans,
  first = 0,
  after = 0,
  ahead,
  apart = false,
  className = '',
  ...props
}: LinesProps) {
  const wide = Math.max(1, lines[0].values.length + after);
  const inside = (moment: number) => Math.min(wide, Math.max(0, moment));
  const gaps = gapsIn(lines, first, spans);
  const ends = lines.map(({ values }) => {
    const last = values.findLastIndex((value) => value !== null);
    return last < 0 ? null : { x: middleOf(last), y: heightOf(values[last] ?? 0, max) };
  });
  const [end] = ends;
  return (
    <div
      {...props}
      role="img"
      aria-label={label}
      className={`ui-lines ${apart ? 'ui-lines-apart ' : ''}${className}`.trim()}
    >
      <svg viewBox={`0 0 ${wide} ${HIGH}`} preserveAspectRatio="none" aria-hidden="true">
        {gaps.length > 0 && (
          <path
            className="ui-lines-gap"
            d={gaps.map(([from, to]) => `M${from} 0H${to + 1}V${HIGH}H${from}Z`).join('')}
          />
        )}
        {lines.map((one, i) => {
          const { line, wash, high } = draw(one, max);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the place of a line is its colour.
            <g key={i} className={`ui-lines-${i + 1}`}>
              {high && <path className="ui-lines-high" d={high} />}
              {lines.length === 1 && <path className="ui-lines-wash" d={wash} />}
              <path className="ui-lines-line" d={line} />
            </g>
          );
        })}
        {limit && (
          <path className="ui-lines-limit" d={`M0 ${heightOf(limit.value, max)}H${wide}`} />
        )}
        {ahead && end && (
          <path
            className={`ui-lines-ahead${stateClass(ahead.state)}`}
            d={`M${end.x} ${end.y}L${inside(ahead.at)} ${heightOf(ahead.to, max)}`}
          />
        )}
      </svg>
      {/* What is below may not stretch, so it is HTML. */}
      {spans?.map(
        ({ from, until, text }, i) =>
          until > 0 && (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: two can begin at the same moment, and none has a state of its own.
              key={i}
              className="ui-lines-span"
              title={text}
              style={{
                left: `min(${percent(inside(from) / wide)}, 100% - 3px)`,
                width: percent((inside(until) - inside(from)) / wide),
              }}
            />
          ),
      )}
      {marks?.map(
        ({ at, text, state }, i) =>
          at >= 0 && (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: the same.
              key={i}
              className={`ui-lines-mark${stateClass(state)}`}
              title={text}
              style={{ left: percent(inside(at) / wide) }}
            />
          ),
      )}
      {lines.map(
        (one, i) =>
          ends[i] && (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: as for its line.
              key={i}
              className={`ui-lines-dot ui-lines-${i + 1}`}
              title={'name' in one ? one.name : undefined}
              style={{ left: percent(ends[i].x / wide), top: percent(ends[i].y / HIGH) }}
            />
          ),
      )}
      {limit && (
        <span
          className="ui-lines-name"
          style={{ top: `min(${percent(heightOf(limit.value, max) / HIGH)}, 100% - 1.3em)` }}
        >
          {limit.text}
        </span>
      )}
    </div>
  );
});
