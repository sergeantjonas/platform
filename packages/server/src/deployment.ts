/** What this process is a running copy of. */
export type Deployment = {
  name: string;
  /** The commit the image was built from; `unknown` outside an image. */
  commit: string;
  /** Rises with every deploy; `null` when nothing deployed this process. */
  deployNumber: number | null;
  /**
   * True in the container that tests a new version. The old one still runs
   * beside it, on the same data, so work that starts by itself has to wait.
   */
  isCheck: boolean;
  /**
   * True when its secrets are the examples of `platform.jsonc`, as in the tests
   * and on a laptop. Work that calls others with them can only fail.
   */
  hasExampleSecrets: boolean;
  startedAt: Date;
};

// Here and not beside the code that sets it: a project only gets the
// declarations of files that the types of `index.ts` lead to.
declare module 'fastify' {
  interface FastifyInstance {
    deployment: Deployment;
  }
}

export function readDeployment(name: string, env: NodeJS.ProcessEnv = process.env): Deployment {
  return {
    name,
    commit: env.COMMIT || 'unknown',
    deployNumber: readDeployNumber(env.DEPLOY_NUMBER),
    isCheck: env.DEPLOY_CHECK === 'true',
    hasExampleSecrets: env.EXAMPLE_SECRETS === 'true',
    startedAt: new Date(),
  };
}

// A value that is set but unreadable stops the start. Reporting `null` instead
// would let a deploy wait ten minutes for a number that can never appear.
function readDeployNumber(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return null;
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error(`DEPLOY_NUMBER must be a whole number above zero, but it is "${raw}".`);
  }
  return Number(raw);
}
