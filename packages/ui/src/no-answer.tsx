import { type ComponentProps, type ReactNode, type RefObject, useCallback, useState } from 'react';
import { Button } from './button.js';

/** What this uses of the answer of `useQuery(from(…))`. */
export type OneAnswer = {
  error: unknown;
  errorUpdateCount: number;
  isFetching: boolean;
  /** It waits for a network. */
  isPaused: boolean;
  refetch: () => unknown;
};

export type NoAnswerProps = Omit<ComponentProps<'div'>, 'children'> & {
  query: OneAnswer;
  texts: {
    loading: string;
    /** On the button. */
    again: string;
    /** What went wrong. The error is null when someone comes back while it is asked again. */
    failed: (error: unknown) => ReactNode;
  };
  /** Gets the focus when the button goes. The same object each time, with `tabIndex={-1}`. */
  focus: RefObject<HTMLElement | null>;
};

/**
 * Stands in the place of an answer that is not there: it is under way, or it did not come.
 * Then it says so, with a button that asks again.
 */
export function NoAnswer({ query, texts, focus, className = '', ...props }: NoAnswerProps) {
  // The query has no error while it asks again, and still counts the ones it had.
  const { errorUpdateCount: failures, isFetching, isPaused } = query;
  const isBusy = isFetching || isPaused;
  const [error, setError] = useState(query.error);
  if (query.error && query.error !== error) setError(query.error);

  const keepFocus = useCallback(
    (button: HTMLButtonElement) => () => {
      if (button === document.activeElement) focus.current?.focus();
    },
    [focus],
  );

  return (
    <div {...props} className={`ui-no-answer ${className}`.trim()}>
      <p role="status" className="ui-only-read">
        {isBusy ? texts.loading : ''}
      </p>
      {failures > 0 ? (
        <>
          {/* Another element each time, or a screen reader would not hear the same words twice. */}
          <div role="alert" key={failures}>
            {texts.failed(error)}
          </div>
          <Button
            variant="outline"
            busy={isBusy}
            onClick={({ currentTarget }) => {
              // Safari gives a button no focus at a click, and it could then not be passed on.
              currentTarget.focus();
              query.refetch();
            }}
            ref={keepFocus}
          >
            {isBusy ? texts.loading : texts.again}
          </Button>
        </>
      ) : (
        <p aria-hidden="true">{texts.loading}</p>
      )}
    </div>
  );
}
