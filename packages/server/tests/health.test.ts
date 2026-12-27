import { type AppOptions, createServer, type Server } from '@vyoh/server';
import { afterEach, expect, test, vi } from 'vitest';

const COMMIT = 'a'.repeat(40);

afterEach(() => vi.unstubAllEnvs());

function build(options: AppOptions = {}) {
  return createServer({
    name: 'test',
    logger: false,
    toJsonSchema: (schema) => schema,
    ...options,
  });
}

test('/health names the commit and the deploy number that run', async () => {
  vi.stubEnv('COMMIT', COMMIT);
  vi.stubEnv('DEPLOY_NUMBER', '12');

  const response = await build().inject('/health');

  expect(response.statusCode).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.json()).toEqual({ status: 'ok', commit: COMMIT, deployNumber: 12 });
});

test('outside an image there is no commit and no deploy number', async () => {
  vi.stubEnv('COMMIT', undefined);
  vi.stubEnv('DEPLOY_NUMBER', undefined);

  const response = await build().inject('/health');

  expect(response.json()).toEqual({ status: 'ok', commit: 'unknown', deployNumber: null });
});

test('a route can say what runs', async () => {
  const app = build();
  app.register(async (api: Server) => {
    api.get('/api/name', async () => ({ name: api.deployment.name }));
  });

  expect((await app.inject('/api/name')).json()).toEqual({ name: 'test' });
});

test.each([
  { given: 'true', isCheck: true },
  { given: '', isCheck: false },
  { given: undefined, isCheck: false },
])('with DEPLOY_CHECK as $given, isCheck is $isCheck', async ({ given, isCheck }) => {
  vi.stubEnv('DEPLOY_CHECK', given);
  const app = build();
  await app.ready();

  expect(app.deployment.isCheck).toBe(isCheck);
});

test('the app knows whether its secrets are the examples', async () => {
  for (const [given, hasExampleSecrets] of [
    ['true', true],
    [undefined, false],
  ] as const) {
    vi.stubEnv('EXAMPLE_SECRETS', given);
    const app = build();
    await app.ready();
    expect(app.deployment.hasExampleSecrets).toBe(hasExampleSecrets);
  }
});

test.each(['0', '-1', '1.5', '012', 'twelve'])(
  'a deploy number of %s stops the start',
  async (raw) => {
    vi.stubEnv('DEPLOY_NUMBER', raw);

    await expect(build().ready()).rejects.toThrow(
      `DEPLOY_NUMBER must be a whole number above zero`,
    );
  },
);

type Shape = { properties: Record<string, unknown>; required: string[] };

// Everything that asks /health relies on this. Add a new field here once it is
// live, and never change or remove one: projects update at different times.
const PROMISED: Shape = {
  properties: {
    status: { type: 'string', const: 'ok' },
    commit: { type: 'string' },
    deployNumber: { type: ['integer', 'null'] },
  },
  required: ['status', 'commit', 'deployNumber'],
};

/** What someone who relies on `promised` would miss. A new field is not in it. */
function broken(promised: Shape, now: Shape): string[] {
  return Object.entries(promised.properties)
    .filter(([name, shape]) => {
      const same = JSON.stringify(now.properties[name]) === JSON.stringify(shape);
      return !same || (promised.required.includes(name) && !now.required.includes(name));
    })
    .map(([name]) => name);
}

test('/health still has every field that was promised', async () => {
  let now: Shape | undefined;
  const app = build({
    beforeRoutes: (early) => {
      early.addHook('onRoute', ({ method, url, schema }) => {
        if (method === 'GET' && url === '/health') {
          now = (schema?.response as Record<string, Shape> | undefined)?.[200];
        }
      });
    },
  });
  await app.ready();

  expect(now && broken(PROMISED, now)).toEqual([]);
});

test('a new field in /health is free, and one that is renamed, removed or changed is not', () => {
  const { commit, ...others } = PROMISED.properties;
  const more = { properties: { ...PROMISED.properties, host: {} }, required: PROMISED.required };
  const renamed = {
    properties: { ...others, sha: commit },
    required: ['status', 'sha', 'deployNumber'],
  };
  const removed = { properties: others, required: ['status', 'deployNumber'] };
  const optional = { properties: PROMISED.properties, required: ['status', 'deployNumber'] };
  const retyped = { ...PROMISED, properties: { ...others, commit: { type: 'integer' } } };

  expect(broken(PROMISED, more)).toEqual([]);
  for (const changed of [renamed, removed, optional, retyped]) {
    expect(broken(PROMISED, changed)).toEqual(['commit']);
  }
});
