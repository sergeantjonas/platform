import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { type RequestListener, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { docker, dockerOutput } from '../../deployer/src/docker.ts';
import { readImage } from '../../images/lib/image.ts';
import { aProject, passOn } from '../../keycloak/tests/front.ts';

const PREFIX = 'gate-test-';
/** As on the server. */
const LIMITS = [
  ...['--memory', '64m', '--memory-swap', '64m', '--cpus', '1', '--pids-limit', '128'],
  ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only'],
];

/** The gate of one server, with files of its own. */
export class Gate {
  readonly #container: string;
  readonly #folder = mkdtempSync(join(tmpdir(), PREFIX));
  readonly #variables: Record<string, string>;
  readonly name: string;
  readonly secret = randomBytes(24).toString('hex');
  readonly password = randomBytes(24).toString('hex');
  port = 0;

  constructor(name: string, variables: Record<string, string> = {}) {
    this.name = name;
    this.#container = `${PREFIX}${name}-${process.pid}`;
    this.#variables = variables;
    const hash = createHash('sha1').update(this.password).digest('base64');
    const files = {
      'gate-secret': this.secret,
      'gate-cookie-key': randomBytes(16).toString('hex'),
      'gate-password': `owner:{SHA}${hash}`,
    };
    chmodSync(this.#folder, 0o755);
    // Without a line end: the gate takes that as a part of the secret.
    for (const [file, content] of Object.entries(files))
      writeFileSync(join(this.#folder, file), content, { mode: 0o644 });
  }

  async start(): Promise<void> {
    const variables = { OAUTH2_PROXY_CLIENT_ID: this.name, ...this.#variables };
    await docker([
      ...['run', '--detach', '--name', this.#container, ...LIMITS],
      ...['--add-host', 'host.docker.internal:host-gateway', '--publish', '127.0.0.1::4180'],
      ...['--volume', `${this.#folder}:/run/secrets:ro`],
      ...Object.entries(variables).flatMap(([name, value]) => ['--env', `${name}=${value}`]),
      readImage('gate').tag,
    ]);
    await this.#untilItAnswers();
  }

  async restart(): Promise<void> {
    await docker(['restart', this.#container]);
    await this.#untilItAnswers();
  }

  async #untilItAnswers(): Promise<void> {
    this.port = Number((await docker(['port', this.#container, '4180'])).split(':').at(-1));
    const deadline = performance.now() + 20_000;
    for (;;) {
      const answer = await fetch(`http://127.0.0.1:${this.port}/ping`).catch(() => undefined);
      if (answer?.ok) return;
      if (performance.now() > deadline) throw new Error(`No gate:\n${await this.log()}`);
      await wait(100);
    }
  }

  /** What it answers nginx, for a visitor who sends these headers. */
  async lets(headers: Record<string, string>): Promise<number> {
    const url = `http://127.0.0.1:${this.port}/oauth2/auth`;
    return (await fetch(url, { headers, redirect: 'manual' })).status;
  }

  async log(): Promise<string> {
    const { stdout, stderr } = await dockerOutput(['logs', this.#container]);
    return `${stdout}${stderr}`;
  }

  async remove(): Promise<void> {
    await docker(['rm', '--force', this.#container]);
    rmSync(this.#folder, { recursive: true, force: true });
  }
}

/**
 * What nginx does around the gate, as far as the gate notices: it asks for each request,
 * and sends who is not signed in to Keycloak. Its real entry is in `infra`.
 */
export function behind(gateOf: (host: string) => Gate): RequestListener {
  return (asked, answer) => {
    const gate = gateOf(asked.headers.host ?? '');
    if (asked.url?.startsWith('/oauth2/')) return passOn(gate.port, asked, answer);
    const { host, cookie } = asked.headers;
    const headers = { host, ...(cookie && { cookie }) };
    const question = { host: '127.0.0.1', port: gate.port, path: '/oauth2/auth', headers };
    request(question, (got) => {
      got.resume();
      if (got.statusCode === 202) {
        const fresh = got.headers['set-cookie'];
        if (fresh) answer.setHeader('set-cookie', fresh);
        return aProject(asked, answer);
      }
      asked.headers['x-auth-request-redirect'] = asked.url;
      asked.url = '/oauth2/start';
      passOn(gate.port, asked, answer);
    })
      .on('error', () => answer.writeHead(500).end())
      .end();
  };
}
