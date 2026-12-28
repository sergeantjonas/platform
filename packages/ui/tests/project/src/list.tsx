import { QueryClientProvider, useInfiniteQuery } from '@tanstack/react-query';
import { ListEnd, type ListEndProps } from '@vyoh/ui/list-end';
import { useState } from 'react';
import * as z from 'zod/mini';
import { createQueryClient, pagesOf } from './query.ts';

const rowsSchema = z.object({
  items: z.array(z.object({ id: z.number() })),
  next: z.nullable(z.string()),
});

export const listTexts: ListEndProps['texts'] = {
  more: 'Show more',
  loading: 'Loading…',
  again: 'Try again',
  failed: () => 'The server did not answer.',
  end: 'That is all.',
  added: (count, total) => `${count} more, ${total} in all`,
};
/** A list with a next page, without a server. */
export const someList: ListEndProps['list'] = {
  data: [1],
  error: null,
  isError: false,
  isPaused: false,
  isPlaceholderData: false,
  hasNextPage: true,
  isFetching: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  errorUpdateCount: 0,
  fetchNextPage: () => {},
  refetch: () => {},
};

function Rows({ onlyByHand }: { onlyByHand: boolean }) {
  const [kind, setKind] = useState('all');
  const list = useInfiniteQuery({ ...pagesOf('/api/rows', rowsSchema, { kind }), retry: false });
  return (
    <main className="p-4">
      <h1>Rows</h1>
      {['all', 'other'].map((kind) => (
        <button key={kind} type="button" onClick={() => setKind(kind)}>
          Only {kind}
        </button>
      ))}
      <ul>
        {list.data?.map(({ id }) => (
          <li key={id} className="h-20 border-b">
            <a href={`#${id}`}>Row {id}</a>
          </li>
        ))}
      </ul>
      <ListEnd list={list} texts={listTexts} onlyByHand={onlyByHand} />
      <footer>The footer</footer>
    </main>
  );
}

export function ListPage({ onlyByHand = false }: { onlyByHand?: boolean }) {
  const [client] = useState(() => createQueryClient({ report: () => {} }));
  return (
    <QueryClientProvider client={client}>
      <Rows onlyByHand={onlyByHand} />
    </QueryClientProvider>
  );
}
