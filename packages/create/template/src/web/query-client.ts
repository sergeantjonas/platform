import { QueryClient } from '@tanstack/react-query';

/** The server answered, but not as the contract says. Asking again will not help. */
export class UnexpectedAnswer extends Error {}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failures, error) => failures < 1 && !(error instanceof UnexpectedAnswer),
      },
    },
  });
}
