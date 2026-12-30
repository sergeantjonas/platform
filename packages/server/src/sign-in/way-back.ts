const LONGEST = 1_000;

/**
 * The page of this project that `to` names, worked out as a browser does it. A browser
 * leaves out a tab, and reads `\` as `/`, so the first characters say nothing about where
 * an address goes. Whatever is not a page here becomes the first page.
 */
export function pageHere(to: unknown, origin: string): string {
  // It travels in a cookie, and nginx takes 4 kB of headers in one answer.
  if (typeof to !== 'string' || to.length > LONGEST || !URL.canParse(to, origin)) return '/';
  const url = new URL(to, origin);
  if (url.origin !== origin) return '/';
  // A path that starts with two is the name of another site in the next address.
  const path = url.pathname.replace(/^\/+/, '/');
  // Those begin or end a sign-in, and could go on for ever.
  if (path.startsWith('/auth/')) return '/';
  return `${path}${url.search}${url.hash}`;
}
