// Starts Keycloak on this computer to look at the sign-in page, with three projects
// that send someone there. The looks of `tests/looks` are here too. Passkeys belong to
// `localhost`. Everything is removed when it stops.
//
//   pnpm run page

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { readImage } from '../../images/lib/image.ts';
import { writeLook } from '../scripts/lib/look.ts';
import { buildTheme } from '../theme/build.ts';
import { Server } from './server.ts';
import { Admin, PROJECT } from './visitor.ts';

const ADDRESS = 'http://localhost:4480';
const REALM = `${ADDRESS}/realms/vyoh/protocol/openid-connect`;
const PROJECTS = {
  hello: { port: 4481, title: 'hello', what: 'has no look at sign-in, so it gets the platform’s' },
  market: { port: 4482, title: 'Market', what: 'has a loud look, in light and dark' },
  cinema: { port: 4483, title: 'Cinema', what: 'has a look that is only dark' },
};
type Name = keyof typeof PROJECTS;
const at = (name: Name) => `http://localhost:${PROJECTS[name].port}`;

const folder = mkdtempSync(join(tmpdir(), 'keycloak-test-'));
const theme = join(folder, 'theme');
for (const name of ['market', 'cinema'] as const) {
  const look = readFileSync(join(import.meta.dirname, `looks/${name}.css`), 'utf8');
  writeLook(join(folder, 'looks'), look, { name, title: PROJECTS[name].title });
}
buildTheme(theme, [join(import.meta.dirname, '../looks'), join(folder, 'looks')]);

const server = new Server('page', { address: ADDRESS, port: 4480, themes: { vyoh: theme } });
async function stop(): Promise<void> {
  await server.remove();
  rmSync(folder, { recursive: true, force: true });
  process.exit();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);

console.log('Starting Keycloak…');
await server.makeDatabase();
await server.start(readImage('keycloak').tag);
await server.bringInSettings(readImage('keycloak').tag);
const settings = new Admin(server, 'settings');
await settings.changeRealm({ webAuthnPolicyPasswordlessRpId: 'localhost' });
await settings.makeAccount('someone', 'welcome');
await settings.makeNewAccount('new', 'welcome');
const deployer = new Admin(server, 'deployer');
for (const name of Object.keys(PROJECTS) as Name[]) {
  await deployer.change('POST', '/clients', {
    ...PROJECT,
    clientId: `project-${name}`,
    baseUrl: at(name),
    redirectUris: [`${at(name)}/`],
    attributes: { 'post.logout.redirect.uris': `${at(name)}/?out` },
  });
}

/** A page of a project, with the styles of its look. */
function pageOf(name: Name, signedIn: boolean): string {
  const { title, what } = PROJECTS[name];
  const signIn = (extra = {}) =>
    `${REALM}/auth?${new URLSearchParams({
      client_id: `project-${name}`,
      redirect_uri: `${at(name)}/`,
      ...{ response_type: 'code', scope: 'openid', ...extra },
    })}`;
  const out = `${REALM}/logout?${new URLSearchParams({
    client_id: `project-${name}`,
    post_logout_redirect_uri: `${at(name)}/?out`,
  })}`;
  const link = (address: string, text: string) => `<li><a href="${address}">${text}</a></li>`;
  const others = (Object.keys(PROJECTS) as Name[]).filter((other) => other !== name);
  const look = {
    hello: '',
    market: `data-look="project-market"`,
    cinema: `data-look="project-cinema" data-mode="dark"`,
  }[name];
  const choice = (mode: string) =>
    `<button class="ui-button ui-button-outline" onclick="choose('${mode}')">${mode}</button>`;
  return `<!doctype html>
<html lang="en" ${look}>
<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<script src="/js"></script><link rel="stylesheet" href="/css">
<style>
  body > div { max-width: 36rem } ul { display: grid; gap: 0.5rem; margin: 0.75rem 0; padding-left: 1.25rem }
  section { margin-top: 1.5rem } main > .ui-button { width: 12rem; margin-top: 1rem }
  .modes { display: flex; gap: 0.5rem } .modes .ui-button { width: auto }
</style>
<div><p id="kc-header">A project on this computer</p><main><h1>${title}</h1>
<p>This one ${what}.</p>
<p>${signedIn ? '<b>You are signed in.</b>' : 'You are not signed in.'}</p>
<a class="ui-button ui-button-primary" href="${signedIn ? out : signIn()}">${signedIn ? 'Sign out' : 'Sign in'}</a>
<section><b>Accounts,</b> both with the password <b>welcome</b>
<ul><li><b>new</b> signs in for the first time: choose a password, and add a passkey. Sign out, and sign in with it</li>
<li><b>someone</b> just signs in</li></ul></section>
<section><b>Other pages</b><ul>
${link(signIn({ redirect_uri: 'http://localhost:1/' }), 'An error, with a link back to here')}
${signedIn ? link(signIn({ prompt: 'login' }), 'Being asked for the password once more') : ''}
<li>A page that has expired: give a wrong password, sign in as <b>new</b>, and go back once</li></ul></section>
<section><b>Light or dark,</b> which sign-in follows
<div class="modes">${['system', 'light', 'dark'].map(choice).join('')}</div></section>
<section><b>Other projects</b><ul>
${others.map((other) => link(at(other), PROJECTS[other].title)).join('\n')}</ul></section>
</main></div>
<script>function choose(mode) {
  document.cookie = 'vyoh-mode=' + mode + '; path=/; samesite=lax; max-age=' + (mode === 'system' ? 0 : 31536000);
  location.reload();
}</script>`;
}

const properties = readFileSync(join(theme, 'login/theme.properties'), 'utf8');
const resources = join(theme, 'login/resources');
const built = (kind: 'styles' | 'scripts') =>
  readFileSync(join(resources, new RegExp(`^${kind}=(.*)$`, 'm').exec(properties)?.[1] ?? ''));
for (const name of Object.keys(PROJECTS) as Name[]) {
  createServer(({ url = '', headers }, answer) => {
    const { pathname, searchParams } = new URL(url, at(name));
    const send = (type: string, body: string | Buffer) =>
      answer.setHeader('content-type', type).end(body);
    if (pathname === '/css') return send('text/css', `${built('styles')}`.replaceAll('../', '/'));
    if (pathname === '/js') {
      const mode = join(import.meta.dirname, '../../packages/ui/mode.js');
      return send('text/javascript', readFileSync(mode));
    }
    if (pathname.startsWith('/fonts/'))
      return send('font/woff2', readFileSync(join(resources, 'fonts', basename(pathname))));
    if (pathname !== '/') return answer.writeHead(404).end();
    // Kept for every project here, as Keycloak does.
    if (searchParams.has('code') || searchParams.has('out')) {
      const age = searchParams.has('code') ? '' : '; max-age=0';
      const cookie = `signed-in=yes; path=/${age}`;
      return answer.writeHead(303, { location: '/', 'set-cookie': cookie }).end();
    }
    return send('text/html', pageOf(name, headers.cookie?.includes('signed-in=yes') ?? false));
  }).listen(PROJECTS[name].port, 'localhost');
}
console.log(`Open ${at('hello')}, and stop this with ctrl+c.`);
