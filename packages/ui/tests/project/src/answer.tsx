import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { NoAnswer, type NoAnswerProps } from '@vyoh/ui/no-answer';
import { useRef, useState } from 'react';
import * as z from 'zod/mini';
import { createQueryClient, from } from './query.ts';

const noteQuery = from('/api/note', z.object({ title: z.string() }));

export const answerTexts: NoAnswerProps['texts'] = {
  loading: 'Asking…',
  again: 'Try again',
  failed: (error) => (error as Error | null)?.message ?? 'It did not come.',
};
/** One that is under way for the first time, without a server. */
export const noAnswer: NoAnswerProps['query'] = {
  error: null,
  errorUpdateCount: 0,
  isFetching: true,
  isPaused: false,
  refetch: () => {},
};

function Note() {
  const note = useQuery({ ...noteQuery, retry: false });
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <main className="p-4">
      <h1 ref={heading} tabIndex={-1}>
        Note
      </h1>
      {note.data ? (
        <p>{note.data.title}</p>
      ) : (
        <NoAnswer query={note} texts={answerTexts} focus={heading} />
      )}
      <a href="#elsewhere">Elsewhere</a>
    </main>
  );
}

export function AnswerPage() {
  const [client] = useState(() => createQueryClient({ report: () => {} }));
  return (
    <QueryClientProvider client={client}>
      <Note />
    </QueryClientProvider>
  );
}
