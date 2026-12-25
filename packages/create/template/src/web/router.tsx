import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Link,
} from '@tanstack/react-router';
import { HelloPage, helloQuery } from './hello.tsx';

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  notFoundComponent: NotFound,
});

const helloRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  // Starts the request as soon as the address matches, before React renders.
  // Not awaited: the page shows its own waiting and error states.
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(helloQuery);
  },
  component: HelloPage,
});

function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 px-5 py-12 sm:px-8">
      <h1 className="text-4xl font-semibold tracking-tight">Nothing here</h1>
      <p className="text-lg text-muted-foreground">This address does not lead anywhere.</p>
      <p>
        <Link to="/" className="font-medium underline underline-offset-4">
          Back to the start
        </Link>
      </p>
    </main>
  );
}

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree: rootRoute.addChildren([helloRoute]),
    context: { queryClient },
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
