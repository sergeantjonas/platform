import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {
  createServer as createProxy,
  type IncomingMessage,
  type RequestListener,
  request,
  type Server,
  type ServerResponse,
} from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGzip } from 'node:zlib';
import { ADDRESS, ADMIN_ADDRESS, type Server as Keycloak } from './server.ts';

/**
 * What stands between a browser and Keycloak on the server: the names under
 * `vyoh.gg`, the certificate and nginx. A browser gets it as its proxy, and then
 * finds Keycloak at its real address, which its passkeys belong to. Every other name
 * under `vyoh.gg` is a project, and nothing else exists.
 */
export class Front {
  readonly #proxy: Server;
  /** The other sites that a browser asked for. */
  readonly elsewhere: string[] = [];
  /** For a program that has to trust it. */
  readonly certificate: Buffer;

  /** `project` answers for every name but that of Keycloak. */
  constructor(keycloak: Pick<Keycloak, 'port'>, project: RequestListener = aProject) {
    const own = certificate();
    this.certificate = own.cert;
    const site = createServer(own, (asked, answer) => {
      if (`https://${asked.headers.host}` === ADDRESS) return passOn(keycloak.port, asked, answer);
      project(asked, answer);
    });
    // The admin page has an address of its own, which the owner reaches over ssh.
    this.#proxy = createProxy((asked, answer) => {
      const { origin, pathname, search } = new URL(asked.url ?? '');
      if (origin !== ADMIN_ADDRESS) {
        this.elsewhere.push(origin);
        answer.writeHead(502).end();
        return;
      }
      asked.url = `${pathname}${search}`;
      passOn(keycloak.port, asked, answer, 'http');
    });
    this.#proxy.on('connect', ({ url = '' }, socket) => {
      socket.on('error', () => socket.destroy());
      if (!/^[\w.-]+\.vyoh\.gg:443$/.test(url)) {
        this.elsewhere.push(url);
        socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        return;
      }
      socket.write('HTTP/1.1 200 OK\r\n\r\n');
      site.emit('connection', socket);
    });
  }

  async open(): Promise<string> {
    await new Promise<void>((done) => this.#proxy.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(this.#proxy.address() as AddressInfo).port}`;
  }

  close(): void {
    this.#proxy.close();
    this.#proxy.closeAllConnections();
  }
}

export const aProject: RequestListener = (_, answer) => {
  answer.setHeader('content-type', 'text/html');
  answer.end(`<!doctype html><html lang="en"><title>A project</title><h1>A project</h1>`);
};

/** As nginx does it, which also compresses the page itself. */
export function passOn(
  port: number,
  asked: IncomingMessage,
  answer: ServerResponse,
  protocol = 'https',
): void {
  const { url, method, headers } = asked;
  const passed = request({
    ...{ host: '127.0.0.1', port, path: url, method },
    headers: { ...headers, 'x-forwarded-proto': protocol, 'x-forwarded-host': headers.host },
  });
  passed.on('error', () => answer.writeHead(502).end());
  passed.on('response', (got) => {
    const isPage = got.headers['content-type']?.startsWith('text/html');
    if (!isPage || got.headers['content-encoding']) {
      answer.writeHead(got.statusCode ?? 502, got.headers);
      got.pipe(answer);
      return;
    }
    const { 'content-length': _, ...others } = got.headers;
    answer.writeHead(got.statusCode ?? 502, { ...others, 'content-encoding': 'gzip' });
    got.pipe(createGzip()).pipe(answer);
  });
  asked.pipe(passed);
}

/** Made for each run. The browsers of the tests take any. */
function certificate(): { key: Buffer; cert: Buffer } {
  const folder = mkdtempSync(join(tmpdir(), 'keycloak-test-'));
  const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
  try {
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2'],
        ...['-keyout', key, '-out', cert],
        ...['-subj', '/CN=vyoh.gg', '-addext', 'subjectAltName=DNS:*.vyoh.gg'],
      ],
      { stdio: 'pipe' },
    );
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
