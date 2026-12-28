import {
  type AriaAttributes,
  type ComponentProps,
  type ReactNode,
  useCallback,
  useRef,
} from 'react';

/** What a link to a page needs. */
export type PageLink = Pick<AriaAttributes, 'aria-current'> & {
  className: string;
  children: ReactNode;
};

export type PagesProps = Omit<ComponentProps<'div'>, 'children'> & {
  /** The page that is open, from 1 on. */
  page: number;
  perPage: number;
  /** How many rows there are on all pages. */
  total: number;
  texts: {
    /** The name of the links together, for a screen reader. */
    label: string;
    previous: string;
    next: string;
    /** Such as "81 to 100 of 1,240". */
    range: (from: number, to: number, total: number) => string;
  };
  /** Draws the link to a page, with these props on it. */
  link: (props: PageLink, page: number) => ReactNode;
};

const from = (first: number, count: number) => Array.from({ length: count }, (_, i) => first + i);

/** Seven places at most, so that "next" stays where it is. A 0 is a gap. */
function placesOf(page: number, last: number): number[] {
  if (last <= 7) return from(1, last);
  if (page <= 4) return [...from(1, 5), 0, last];
  if (page > last - 4) return [1, 0, ...from(last - 4, 5)];
  return [1, 0, ...from(page - 1, 3), 0, last];
}

/** The links to the numbered pages of a list, and which rows are on this one. */
export function Pages({ page, perPage, total, texts, link, className = '', ...props }: PagesProps) {
  const last = Math.max(1, Math.ceil(total / perPage));
  // An old link can lead past the end, and someone can write anything in an address.
  const isThere = Number.isInteger(page) && page >= 1 && page <= last;
  const near = isThere ? page : page > last ? last : 1;

  const list = useRef<HTMLUListElement>(null);
  // At an end the link goes, and the focus with it. It then goes on to the number beside it,
  // which is the first or the last page.
  const keepFocus = useCallback(
    (link: HTMLSpanElement) => () => {
      if (!link.contains(document.activeElement)) return;
      const isNext = link.matches('li:last-child > *');
      list.current
        ?.querySelector<HTMLElement>(`li:nth-${isNext ? 'last-' : ''}child(2) .ui-page`)
        ?.focus();
    },
    [],
  );
  const step = (to: number, words: string, side: string) => {
    const className = `ui-page ui-page-${side}`;
    const children = <span>{words}</span>;
    const isOver = to < 1 || to > last;
    return (
      <li>
        {isOver ? (
          // Not a link to this page, which a router would mark as the one that is open.
          <span key="over" aria-hidden="true" className={`${className} ui-page-over`}>
            {children}
          </span>
        ) : (
          <span key="link" ref={keepFocus}>
            {link({ className, children }, to)}
          </span>
        )}
      </li>
    );
  };
  const gap = (name: string, key: string) => (
    <li key={key} aria-hidden="true" className={`ui-page-gap ${name}`}>
      …
    </li>
  );
  return (
    <div {...props} className={`ui-pages ${className}`.trim()}>
      <p role="status">
        {total > 0 &&
          isThere &&
          texts.range((page - 1) * perPage + 1, Math.min(page * perPage, total), total)}
      </p>
      {(last > 1 || !isThere) && (
        <nav aria-label={texts.label}>
          <ul ref={list}>
            {step(isThere ? page - 1 : page > last ? last : 0, texts.previous, 'previous')}
            {placesOf(near, last).flatMap((to, i) => {
              if (to === 0) return gap('ui-page-wide', `gap ${i}`);
              const isKept = last <= 3 || to === 1 || to === near || to === last;
              const item = (
                <li key={to} className={isKept ? undefined : 'ui-page-wide'}>
                  {link(
                    {
                      className: 'ui-page',
                      'aria-current': to === page ? 'page' : undefined,
                      children: to,
                    },
                    to,
                  )}
                </li>
              );
              // Where there is no room, only three numbers stay, with gaps of their own.
              if (last > 3 && to === near && near > 2)
                return [gap('ui-page-narrow', 'before'), item];
              if (last > 3 && to === last && near < last - 1)
                return [gap('ui-page-narrow', 'after'), item];
              return item;
            })}
            {step(isThere ? page + 1 : page > last ? 0 : 1, texts.next, 'next')}
          </ul>
        </nav>
      )}
    </div>
  );
}
