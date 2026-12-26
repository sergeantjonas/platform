import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'vitest';

export type Fault =
  | 'refuses'
  /** In the middle of a good answer, or of the upload. */
  | 'breaks off'
  /** After it did what was asked. */
  | 'answers late'
  | 'kept something else';
type Context = Pick<TestContext, 'onTestFinished'>;

/** Later than the tests wait for an answer. */
const LATE_MS = 3_000;
export const BUCKET = 'copies';

/** Answers like Backblaze, with the given faults first, one per call of that kind. */
export async function standInForBackblaze(
  context: Context,
  faults: { signIn?: Fault[]; target?: Fault[]; upload?: Fault[] } = {},
  allowed: object = {
    capabilities: ['writeFiles'],
    buckets: [{ id: 'id-of-copies', name: BUCKET }],
    namePrefix: null,
  },
) {
  const copies: { name: string; content: Buffer }[] = [];
  const calls: string[] = [];
  const address = await listen(context, async (request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '', 'http://localhost');
    const { authorization, host } = request.headers;
    // As the one who asks calls this machine.
    const here = `http://${host}`;
    const say = (fault: Fault | undefined, answer: object) => {
      if (fault === 'refuses') return json(response, 503, busy);
      if (fault === 'breaks off') return breakOff(response, answer);
      setTimeout(() => json(response, 200, answer), fault === 'answers late' ? LATE_MS : 0);
    };
    const refuse = () => json(response, 401, { status: 401, code: 'unauthorized', message: 'no' });

    if (pathname === '/b2api/v4/b2_authorize_account') {
      calls.push('sign in');
      if (authorization !== `Basic ${btoa('the-id:the-key')}`) return refuse();
      const storageApi = { apiUrl: here, allowed };
      return say(faults.signIn?.shift(), {
        authorizationToken: 'account',
        apiInfo: { storageApi },
      });
    }
    if (pathname === '/b2api/v4/b2_get_upload_url') {
      calls.push('target');
      if (authorization !== 'account') return refuse();
      if (searchParams.get('bucketId') !== 'id-of-copies') return refuse();
      return say(faults.target?.shift(), {
        uploadUrl: `${here}/upload`,
        authorizationToken: 'upload',
      });
    }
    calls.push('upload');
    if (pathname !== '/upload' || authorization !== 'upload') return refuse();
    const fault = faults.upload?.shift();
    if (fault === 'breaks off') {
      request.once('data', () => request.destroy());
      return;
    }
    const content = Buffer.concat(await request.toArray());
    const { 'x-bz-file-name': name, 'x-bz-content-sha1': sha1 } = request.headers;
    // Backblaze wants to know the length before it starts.
    const whole = Number(request.headers['content-length']) === content.length;
    if (!whole || createHash('sha1').update(content).digest('hex') !== sha1) {
      return json(response, 400, { status: 400, code: 'bad_request', message: 'other content' });
    }
    if (fault !== 'refuses') copies.push({ name: String(name), content });
    say(fault, { contentSha1: fault === 'kept something else' ? 'another' : sha1 });
  });
  return { address, copies, calls };
}

const busy = { status: 503, code: 'service_unavailable', message: 'no tomes available' };

/** Answers like healthchecks.io, with the given answers first. */
export async function standInForHealthchecks(context: Context, answers: string[] = []) {
  const reports: { ok: boolean; text: string }[] = [];
  const address = await listen(context, async (request, response) => {
    const text = Buffer.concat(await request.toArray()).toString();
    const answer = answers.shift() ?? 'OK';
    if (answer === 'OK' && request.method === 'POST') {
      reports.push({ ok: request.url === '/the-check', text });
    }
    response.end(answer);
  });
  return { address: `${address}/the-check`, reports };
}

async function listen(
  { onTestFinished }: Context,
  answer: (request: IncomingMessage, response: ServerResponse) => unknown,
): Promise<string> {
  const server = createServer((request, response) => {
    // A request that was broken off on purpose.
    Promise.resolve(answer(request, response)).catch(() => response.destroy());
  });
  // Also for a container, which finds this machine under another name.
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

function json(response: ServerResponse, status: number, answer: object): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(answer));
}

function breakOff(response: ServerResponse, answer: object): void {
  const text = JSON.stringify(answer);
  response.writeHead(200, { 'content-length': text.length });
  response.write(text.slice(0, -5), () => response.destroy());
}
