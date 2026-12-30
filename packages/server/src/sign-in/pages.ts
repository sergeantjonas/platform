import type { FastifyReply, FastifyRequest } from 'fastify';
import { readCookies } from './cookies.ts';

/** What someone can meet on the way, when there is no page of the project to show it. */
const TEXTS = {
  tooOld: {
    status: 400,
    title: 'This sign-in is too old',
    text: 'It took too long, or it was used already.',
    link: 'Sign in again',
  },
  refused: {
    status: 400,
    title: 'Signing in did not work',
    text: 'Nothing is wrong with your account. Trying again usually helps.',
    link: 'Sign in again',
  },
  away: {
    status: 503,
    title: 'Signing in does not work right now',
    text: 'The sign-in of vyoh.gg does not answer. Try again in a few minutes.',
    link: 'Try again',
  },
  notSetUp: {
    status: 503,
    title: 'Nobody can sign in here',
    text: 'This copy of the project was started without its secrets for sign-in.',
    link: undefined,
  },
};

const STYLE = `
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 1rem/1.5 system-ui, sans-serif; }
  main { max-width: 26rem; padding: 1.5rem; }
  h1 { font-size: 1.375rem; line-height: 1.3; margin: 0 0 .5rem; }
  p { margin: 0 0 1rem; }
`;
// It holds nothing of the visitor's, and loads nothing.
const POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function sendPage(
  request: FastifyRequest,
  reply: FastifyReply,
  which: keyof typeof TEXTS,
  to = '/',
): FastifyReply {
  const { status, title, text, link } = TEXTS[which];
  // The choice that someone made in any project.
  const chosen = readCookies(request).get('vyoh-mode');
  const mode = chosen === 'light' || chosen === 'dark' ? chosen : 'light dark';
  // Encoded, so no character of it means anything in HTML.
  const address = `/auth/sign-in?to=${encodeURIComponent(to).replaceAll("'", '%27')}`;
  return reply
    .code(status)
    .header('content-security-policy', POLICY)
    .type('text/html; charset=utf-8')
    .send(`<!doctype html>
<html lang="en" style="color-scheme: ${mode}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<style>${STYLE}</style>
<main>
<h1>${title}</h1>
<p>${text}</p>
${link ? `<a href="${address}">${link}</a>` : ''}
</main>
</html>
`);
}
