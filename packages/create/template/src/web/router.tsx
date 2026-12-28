import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, createRoute, createRouter } from '@tanstack/react-router';
import { HelloPage, helloQuery } from './hello.tsx';
import { Broken, NotFound, Waiting } from './instead.tsx';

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

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree: rootRoute.addChildren([helloRoute]),
    context: { queryClient },
    // Asks for what a page needs once the mouse is on its link. How long an answer stays
    // good is for the query client alone, so the router keeps none itself.
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    // Going back leads to the same place on the page.
    scrollRestoration: true,
    defaultPendingComponent: Waiting,
    defaultErrorComponent: Broken,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
