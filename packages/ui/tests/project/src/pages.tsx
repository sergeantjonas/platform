import {
  createRootRoute,
  createRouter,
  Link,
  RouterProvider,
  useSearch,
} from '@tanstack/react-router';
import { Pages, type PagesProps } from '@vyoh/ui/pages';
import { useEffect, useState } from 'react';

const count = new Intl.NumberFormat('en');

export const somePages: Omit<PagesProps, 'page'> = {
  perPage: 20,
  total: 1240,
  texts: {
    label: 'Pages',
    previous: 'Previous',
    next: 'Next',
    range: (from, to, total) =>
      `${count.format(from)} to ${count.format(to)} of ${count.format(total)}`,
  },
  link: (props, page) => <a {...props} href={`#page=${page}`} />,
};

const inAddress = (name: string, other: number) =>
  Number(new URLSearchParams(location.hash.slice(1)).get(name) ?? other);
const read = () => ({ page: inAddress('page', 1), total: inAddress('total', 1240) });

/** A list whose page stands in the address. */
export function NumberedPage() {
  const [{ page, total }, setShown] = useState(read);
  useEffect(() => {
    const show = () => setShown(read());
    addEventListener('hashchange', show);
    return () => removeEventListener('hashchange', show);
  }, []);
  return (
    <main className="grid gap-4 p-4">
      <h1>Rows of page {page}</h1>
      <Pages
        {...somePages}
        page={page}
        total={total}
        link={(props, page) => <a {...props} href={`#page=${page}&total=${total}`} />}
      />
    </main>
  );
}

function Routed() {
  const { page = 1 }: { page?: number } = useSearch({ strict: false });
  return (
    <Pages
      {...somePages}
      page={page}
      link={(props, page) => <Link {...props} to="." search={{ page } as never} />}
    />
  );
}
const router = createRouter({ routeTree: createRootRoute({ component: Routed }) });

/** The same with the links of the router, which marks a link to the open page itself. */
export const RoutedPage = () => <RouterProvider router={router} />;
