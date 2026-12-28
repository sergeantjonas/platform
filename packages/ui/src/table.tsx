import { type ComponentProps, type ReactNode, useLayoutEffect, useRef, useState } from 'react';

export type TableProps = Omit<ComponentProps<'table'>, 'aria-label'> & {
  /** The name of the table, for a screen reader. */
  label: string;
};

/**
 * A table in a frame of its own. Where it does not fit, as on a phone, the first column
 * stays in view and the others scroll. `className` and `style` are for the frame.
 */
export function Table({ label, className = '', style, ...props }: TableProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  // Before the first picture, or the column would only stay in view from the second on.
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    // Safari rounds the two in another way, also when everything fits.
    const look = () => setScrolls(element.scrollWidth > element.clientWidth + 1);
    look();
    const size = new ResizeObserver(look);
    // The frame for a window that changes, and the table for rows that do.
    for (const part of [element, ...element.children]) size.observe(part);
    return () => size.disconnect();
  }, []);
  // The keyboard has to get there to scroll, and has no reason to when everything fits.
  const reachable = scrolls && ({ tabIndex: 0, role: 'group', 'aria-label': label } as const);
  return (
    <div ref={frame} className={`ui-table-frame ${className}`.trim()} style={style} {...reachable}>
      <table {...props} className="ui-table" aria-label={label} />
    </div>
  );
}

export type SortHeadingProps<By extends string> = Omit<ComponentProps<'th'>, 'aria-sort'> & {
  /** What this column is called in the address. */
  by: By;
  /** How the table is sorted now, as in the address. A minus in front means descending. */
  sort: string | undefined;
  /** A first click sorts from high to low, as for a date or a size. */
  descendingFirst?: boolean | undefined;
  /** Draws the link to the table that is sorted by `next`, with these props on it. */
  link: (props: { className: string; children: ReactNode }, next: By | `-${By}`) => ReactNode;
};

/** The heading of a column that sorts. */
export function SortHeading<By extends string>({
  by,
  sort,
  descendingFirst = false,
  link,
  children,
  ...props
}: SortHeadingProps<By>) {
  const down = `-${by}` as const;
  const isDown = sort === down;
  const isSorted = isDown || sort === by;
  const goesDown = isSorted ? !isDown : descendingFirst;
  return (
    <th
      scope="col"
      {...props}
      aria-sort={isSorted ? (isDown ? 'descending' : 'ascending') : undefined}
    >
      {link({ className: 'ui-sort', children }, goesDown ? down : by)}
    </th>
  );
}
