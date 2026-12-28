import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { report, retry } from '@vyoh/server/page';

export function createQueryClient(): QueryClient {
  // A query keeps its error to itself, so the server would not hear of an answer that
  // breaks its contract.
  const onError = (error: Error) => report('query', error);
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: { queries: { retry } },
  });
}
