import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { type ClientRequest, request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';

/** Trying again has no use. */
export class Refused extends Error {}

type Question = {
  headers?: Record<string, string>;
  /** What to send, as a text or as the path of a file. Without either it only asks. */
  send?: { text: string } | { file: string };
  /** For all of it, with the answer. */
  limitMs: number;
};

/** Asks an API something, and returns the JSON of a good answer. */
// biome-ignore lint/suspicious/noExplicitAny: the shape of someone else's API, read once where it is used.
export async function ask(what: string, url: string, question: Question): Promise<any> {
  const { status, text } = await askForText(what, url, question);
  let answer: { code?: unknown; message?: unknown } | null;
  try {
    answer = JSON.parse(text);
  } catch {
    // Not what it says: a good answer that lost its end can have a key in it.
    throw new Error(`${what}: ${status}, without an answer that can be read`);
  }
  if (status !== 200) throw new Error(`${what}: ${status} ${answer?.code}: ${answer?.message}`);
  return answer ?? {};
}

export async function askForText(what: string, url: string, { headers, send, limitMs }: Question) {
  const signal = AbortSignal.timeout(limitMs);
  // Not fetch: that kept all of a file of 629 MB in memory while it sent it.
  const start = url.startsWith('https:') ? httpsRequest : httpRequest;
  const request = start(url, { method: send ? 'POST' : 'GET', headers, signal, agent: false });
  try {
    const answered = new Promise<IncomingMessage>((resolve, reject) => {
      request.on('response', resolve);
      request.on('error', reject);
    });
    // Not waited for: it can answer before it has everything, and that counts.
    sendIt(request, send).catch((error) => request.destroy(error));
    const response = await answered;
    const text = Buffer.concat(await response.toArray()).toString();
    return { status: response.statusCode, text };
  } catch (error) {
    if (signal.aborted) throw new Error(`${what}: no answer within ${limitMs / 1000} seconds`);
    throw new Error(`${what}: ${(error as Error).message}`);
  } finally {
    request.destroy();
  }
}

async function sendIt(request: ClientRequest, send: Question['send']): Promise<void> {
  if (send && 'file' in send) {
    // Known before the first byte: Backblaze refuses a file of an unknown length.
    request.setHeader('content-length', (await stat(send.file)).size);
    await pipeline(createReadStream(send.file), request);
  } else {
    request.end(send?.text);
  }
}

const TRIES = 3;

/** Does it again after a failure, with more time in between, and throws the last one. */
export async function tryAgain<Result>(
  work: () => Promise<Result>,
  waitMs: number,
  log: (message: string) => void,
): Promise<Result> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof Refused || attempt >= TRIES) throw error;
      log(`trying again: ${(error as Error).message}`);
      await sleep(attempt * waitMs);
    }
  }
}
