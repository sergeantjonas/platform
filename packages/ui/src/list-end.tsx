import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Button } from './button.js';

/** What this uses of the answer of `useInfiniteQuery(pagesOf(…))`. */
export type LongList = {
  data: readonly unknown[] | undefined;
  error: unknown;
  errorUpdateCount: number;
  hasNextPage: boolean;
  isError: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  /** It waits for a network. */
  isPaused: boolean;
  /** The rows are those of another list, until the ones of this list are there. */
  isPlaceholderData: boolean;
  fetchNextPage: () => unknown;
  refetch: () => unknown;
};

export type ListEndProps = Omit<ComponentProps<'div'>, 'children'> & {
  list: LongList;
  texts: {
    /** On the button. */
    more: string;
    loading: string;
    /** On the button when it did not work. */
    again: string;
    /** What went wrong, for the error of the query. */
    failed: (error: unknown) => ReactNode;
    /** Below the last row. Left out, nothing says that it is the last. */
    end?: string | undefined;
    /** For a screen reader, such as "20 more, 60 in all". */
    added: (count: number, total: number) => string;
  };
  /** Loads the next rows only at a click. For a page with something below the list. */
  onlyByHand?: boolean | undefined;
};

/** How far below the window the next rows are asked for already. */
const AHEAD = '600px';

/**
 * What stands below a list that comes in pages. It asks for the next one near the end, and
 * has a button for it too. It also stands there before the first rows come, or do not come.
 */
export function ListEnd({
  list,
  texts,
  onlyByHand = false,
  className = '',
  ...props
}: ListEndProps) {
  const { hasNextPage, isError, isFetching, isFetchingNextPage, isPaused, errorUpdateCount } = list;
  const place = useRef<HTMLDivElement>(null);
  const rows = list.isPlaceholderData ? undefined : list.data;
  const total = rows?.length ?? 0;

  // What came of the last time that more was asked for. The query itself forgets that when
  // it asks for the whole list again, as after coming back to the tab. All of this changes
  // while drawing, so that no old words are there for a moment.
  const [more, setMore] = useState(() => ({
    /** Someone, or this part, asked. Without a network nothing else says so. */
    isAsked: false,
    isUnderWay: false,
    before: 0,
    errors: 0,
    failures: list.isFetchNextPageError ? 1 : 0,
    added: '',
  }));
  const now = { before: total, errors: errorUpdateCount };
  const isNewError = errorUpdateCount > more.errors;
  // An answer can be there before React has drawn that it was under way.
  const isOver = more.isUnderWay
    ? !isFetchingNextPage && !isPaused
    : more.isAsked &&
      !isFetching &&
      !isPaused &&
      (total > more.before || (isNewError && list.isFetchNextPageError));
  if (isOver) {
    const count = total - more.before;
    setMore({
      ...more,
      isAsked: false,
      isUnderWay: false,
      // Asking for the whole list breaks this off, and that is no second failure.
      failures: isError ? more.failures + (isNewError ? 1 : 0) : 0,
      added: !isError && count > 0 ? texts.added(count, total) : '',
    });
  } else if (isFetchingNextPage && !more.isUnderWay) {
    setMore({ ...more, ...now, isUnderWay: true, added: '' });
  } else if (!isError && more.failures > 0) {
    setMore({ ...more, failures: 0 });
  }

  // The same for the first rows, which have no error while they are asked for again.
  const [first, setFirst] = useState(() => ({
    isFetching,
    errors: errorUpdateCount,
    failures: isError && !rows ? 1 : 0,
  }));
  if (first.isFetching !== isFetching || first.errors !== errorUpdateCount) {
    // Another count without an end is that of another list, such as after a search.
    const isSame = first.errors === errorUpdateCount;
    const failures = isError && !isFetching ? first.failures + 1 : isSame ? first.failures : 0;
    // Another request took the place of what waited for a network.
    if (first.isFetching && !isFetching && !more.isUnderWay) {
      setMore((more) => ({ ...more, isAsked: false }));
    }
    setFirst({ isFetching, errors: errorUpdateCount, failures: rows ? 0 : failures });
  }
  const [error, setError] = useState(list.error);
  if (list.error && list.error !== error) setError(list.error);

  const failures = rows ? more.failures : first.failures;
  const isBusy = rows ? isFetchingNextPage || (isPaused && more.isAsked) : isFetching || isPaused;
  const hasButton = failures > 0 || (rows !== undefined && hasNextPage);
  const askMore = () => {
    setMore({ ...more, ...now, isAsked: true });
    list.fetchNextPage();
  };

  // The newest one, for an effect that does not start again with each draw.
  const ask = useRef(askMore);
  useEffect(() => {
    ask.current = askMore;
  });
  // Not while the list is being asked again, which that would break off, and not after an
  // error, which would come again.
  const loadsItself = !onlyByHand && rows && hasNextPage && !isError && !isFetching;
  useEffect(() => {
    if (!loadsItself || !place.current) return;
    // A new one after each page says at once whether the end is still near.
    const near = new IntersectionObserver(
      (entries) => entries.at(-1)?.isIntersecting && ask.current(),
      { rootMargin: `0px 0px ${AHEAD}` },
    );
    near.observe(place.current);
    return () => near.disconnect();
  }, [loadsItself]);

  // The button goes with the last page. The focus then stays here, and not nowhere.
  const keepFocus = useCallback(
    (button: HTMLButtonElement) => () => {
      if (button === document.activeElement) place.current?.focus({ preventScroll: true });
    },
    [],
  );

  return (
    <div {...props} ref={place} tabIndex={-1} className={`ui-list-end ${className}`.trim()}>
      <p role="status" className="ui-only-read">
        {isBusy ? texts.loading : more.added}
      </p>
      {failures > 0 && (
        // Another element each time, or a screen reader would not hear the same words twice.
        <div role="alert" key={failures}>
          {texts.failed(error)}
        </div>
      )}
      {hasButton ? (
        <Button
          variant="outline"
          busy={isBusy}
          onClick={() => (rows ? askMore() : list.refetch())}
          ref={keepFocus}
        >
          {isBusy ? texts.loading : failures > 0 ? texts.again : texts.more}
        </Button>
      ) : rows ? (
        total > 0 && texts.end && <p>{texts.end}</p>
      ) : (
        <p aria-hidden="true">{texts.loading}</p>
      )}
    </div>
  );
}
