import { queryOptions, useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { type Hello, helloSchema } from '../contract/hello.ts';
import { Button } from './components/ui/button.tsx';
import { UnexpectedAnswer } from './query-client.ts';

export const helloQuery = queryOptions({
  queryKey: ['hello'],
  queryFn: async ({ signal }): Promise<Hello> => {
    const response = await fetch('/api/hello', { signal });
    if (!response.ok) throw new Error(`The server answered with ${response.status}.`);
    // Checked against the contract, so an answer of another shape fails here
    // and not somewhere in the middle of a render.
    const answer = helloSchema.safeParse(await response.json());
    if (!answer.success) {
      // The page shows the same error as for an outage, so the cause goes here.
      console.error('/api/hello does not answer as its contract says.', answer.error);
      throw new UnexpectedAnswer();
    }
    return answer.data;
  },
});

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function HelloPage() {
  const { data, isError, isFetching, errorUpdateCount, refetch } = useQuery(helloQuery);
  // A retry without earlier data counts as a first load again. Having failed
  // before keeps the error and its button in place while it runs.
  const failed = isError || errorUpdateCount > 0;
  const heading = useRef<HTMLHeadingElement>(null);

  // A retry that works takes the error and its button away. Focus then moves to
  // the heading, so the keyboard and a screen reader do not lose their place.
  const retry = async () => {
    const result = await refetch();
    if (result.isSuccess) heading.current?.focus();
  };

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-8 px-5 py-12 sm:px-8">
      <header className="flex flex-col gap-3">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">project-name</h1>
        <p className="text-lg text-pretty text-muted-foreground">One sentence about the project.</p>
      </header>

      <section
        aria-labelledby="running"
        aria-busy={isFetching}
        className="rounded-lg border border-border bg-card p-5 sm:p-6"
      >
        <h2
          id="running"
          ref={heading}
          tabIndex={-1}
          className="text-sm font-medium text-muted-foreground outline-none"
        >
          What is running
        </h2>

        {data ? (
          <>
            <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3">
              <dt className="text-muted-foreground">Project</dt>
              <dd className="font-medium break-words">{data.name}</dd>
              <dt className="text-muted-foreground">Commit</dt>
              <dd className="font-mono text-[0.9375rem] break-all" title={data.commit}>
                {shortCommit(data.commit)}
              </dd>
              <dt className="text-muted-foreground">Started</dt>
              <dd>
                <time dateTime={data.startedAt}>{dateTime.format(new Date(data.startedAt))}</time>
              </dd>
            </dl>
            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
              <Button variant="outline" busy={isFetching} onClick={() => refetch()}>
                {isFetching ? 'Checking…' : 'Check again'}
              </Button>
              {/* Hidden and not removed while a check runs, so the card keeps its size. */}
              {isError ? (
                // What is shown stays: it was true a moment ago.
                <p
                  role="alert"
                  className={`text-sm font-medium text-destructive ${isFetching ? 'invisible' : ''}`}
                >
                  The server did not answer this time.
                </p>
              ) : (
                <p
                  className={`flex items-center gap-2 text-sm text-muted-foreground ${isFetching ? 'invisible' : ''}`}
                >
                  <span aria-hidden="true" className="size-2 rounded-full bg-success" />
                  Answering
                </p>
              )}
            </div>
          </>
        ) : failed ? (
          <div className="mt-4 flex flex-col items-start gap-4">
            <p role="alert" key={errorUpdateCount}>
              <span className="font-medium text-destructive">The server did not answer.</span> It
              may be restarting. Trying again usually helps.
            </p>
            <Button busy={isFetching} onClick={retry}>
              {isFetching ? 'Trying…' : 'Try again'}
            </Button>
          </div>
        ) : (
          <p className="mt-4 text-muted-foreground">Asking the server…</p>
        )}
      </section>
    </main>
  );
}

/** Twelve characters of the hash, and whatever follows it, such as `-dirty`. */
function shortCommit(commit: string): string {
  return commit.replace(/^([0-9a-f]{12})[0-9a-f]*/, '$1');
}
