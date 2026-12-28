import { QueryClientProvider } from '@tanstack/react-query';
import { isNotFound, RouterProvider } from '@tanstack/react-router';
import { reloadAfterDeploy, report, reportErrors } from '@vyoh/server/page';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createQueryClient } from './query-client.ts';
import { createAppRouter } from './router.tsx';
import './styles.css';

reloadAfterDeploy();
reportErrors();

const queryClient = createQueryClient();
const router = createAppRouter(queryClient);

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root element.');

createRoot(root, {
  // The router shows an error of a page in its place, and tells nobody.
  onCaughtError(error, { componentStack }) {
    console.error(error, componentStack);
    if (!isNotFound(error)) report('react', error);
  },
}).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
