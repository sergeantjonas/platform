import type { Server } from '@vyoh/server';
import { helloSchema } from '../contract/hello.ts';

/** The example route. Replace it with the project's own. */
export async function hello(app: Server): Promise<void> {
  app.get('/hello', { schema: { response: { 200: helloSchema } } }, async () => {
    const { name, commit, startedAt } = app.deployment;
    return { name, commit, startedAt: startedAt.toISOString() };
  });
}
