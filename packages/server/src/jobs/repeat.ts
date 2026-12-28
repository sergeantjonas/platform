import type { Server } from '../schemas.ts';

export type Work = {
  /** What the log calls it. */
  name: string;
  /** With more than one thing to do, it stops between two when the server does. */
  do: (stop: AbortSignal) => Promise<void>;
  /** How many milliseconds after the end it begins again. */
  pause: number;
  /** Whether it calls others, which can only fail with the example of a secret. */
  needsSecrets?: boolean | undefined;
};

/**
 * Does something once the server listens and then every so often, one at a time. Not in
 * the check of a new version: the live one does the same work beside it, on the same data.
 */
export const repeat = (work: Work) => async (app: Server) => {
  if (app.deployment.isCheck) return;
  if (work.needsSecrets && app.deployment.hasExampleSecrets) return;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  const closing = new AbortController();
  let isFailing = false;

  async function next(): Promise<void> {
    if (closing.signal.aborted) return;
    try {
      await work.do(closing.signal);
      if (isFailing) app.log.info(`${work.name} works again`);
      isFailing = false;
    } catch (error) {
      // What it was doing when the server stopped says nothing about the work.
      if (closing.signal.aborted) return;
      // The next time makes up for it. Only the first of a row is in the log.
      if (!isFailing) app.log.error(error, `${work.name} failed`);
      isFailing = true;
    }
    if (closing.signal.aborted) return;
    timer = setTimeout(() => {
      running = next();
    }, work.pause);
  }

  // Not when it is ready: the tests and the command that reads the routes get it that far.
  app.addHook('onListen', async () => {
    // Not waited for, because the server has to answer whatever the work does.
    running = next();
  });
  app.addHook('onClose', async () => {
    closing.abort();
    clearTimeout(timer);
    await running;
  });
};
