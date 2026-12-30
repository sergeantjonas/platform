import { useQueryErrorResetBoundary } from '@tanstack/react-query';
import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router';
import { Refused } from '@vyoh/server/page';
import { Button } from '@vyoh/ui/button';
import type { ReactNode } from 'react';

// What the router shows in the place of a page.

export function NotFound() {
  return (
    <Instead title="Nothing here">
      <p className="text-lg text-muted-foreground">This address does not lead anywhere.</p>
      <p>
        <Link to="/" className="font-medium underline underline-offset-4">
          Back to the start
        </Link>
      </p>
    </Instead>
  );
}

/** For an error that the page itself did not catch. `main.tsx` has told the server. */
export function Broken({ error }: ErrorComponentProps) {
  const router = useRouter();
  const queries = useQueryErrorResetBoundary();
  const again = () => {
    // Without this, a query that failed would throw the same error once more.
    queries.reset();
    return router.invalidate();
  };
  return (
    <Instead title="This page does not work">
      <p role="alert" className="text-lg text-muted-foreground">
        {/* A refusal has a text of the server, which is for the visitor. */}
        {error instanceof Refused ? error.message : 'Something went wrong. Trying again can help.'}
      </p>
      <Button className="self-start" onClick={again}>
        Try again
      </Button>
    </Instead>
  );
}

/** For a page whose loader waits for longer than a second. */
export function Waiting() {
  return (
    <Instead>
      <p role="status" className="text-lg text-muted-foreground">
        One moment…
      </p>
    </Instead>
  );
}

function Instead({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 px-5 py-12 sm:px-8">
      {title && (
        <h1 className="text-4xl font-heading font-(--weight-heading) tracking-tight">{title}</h1>
      )}
      {children}
    </main>
  );
}
