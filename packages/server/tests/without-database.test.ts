import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, test } from 'vitest';

const PACKAGE = join(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8'));

// A project with this package and Fastify, and nothing that it did not ask for.
const project = mkdtempSync(join(tmpdir(), 'without-database-'));
afterAll(() => rmSync(project, { recursive: true }));
const copy = join(project, 'node_modules/@vyoh/server');
mkdirSync(copy, { recursive: true });
for (const part of ['package.json', 'dist']) {
  cpSync(join(PACKAGE, part), join(copy, part), { recursive: true });
}
for (const name of [...Object.keys(manifest.dependencies), 'fastify']) {
  mkdirSync(dirname(join(project, 'node_modules', name)), { recursive: true });
  symlinkSync(join(PACKAGE, 'node_modules', name), join(project, 'node_modules', name));
}

function run(code: string): string {
  return execFileSync(process.execPath, ['--input-type=module', '--eval', code], {
    cwd: project,
    encoding: 'utf8',
    env: { ...process.env, COMMIT: 'abc', DEPLOY_NUMBER: '3' },
  });
}

test('a project without a database or sign-in is not asked to install anything for them', () => {
  const { dependencies, peerDependencies, peerDependenciesMeta } = manifest;
  const needed = Object.keys(peerDependencies).filter((name) => !peerDependenciesMeta[name]);

  expect(needed).toEqual(['fastify']);
  expect(Object.keys(dependencies)).not.toContain('pg');
  expect(Object.keys(dependencies)).not.toContain('drizzle-orm');
  expect(Object.keys(dependencies)).not.toContain('openid-client');
});

test('it runs without them, and its /health knows no other answer', () => {
  const said = run(`
    import { createServer } from '@vyoh/server';
    let answers;
    const app = createServer({
      name: 'test',
      logger: false,
      toJsonSchema: (schema) => schema,
      beforeRoutes: (early) => early.addHook('onRoute', ({ method, url, schema }) => {
        if (method === 'GET' && url === '/health') answers = Object.keys(schema.response);
      }),
    });
    const { statusCode, body } = await app.inject('/health');
    const { repeat } = await import('@vyoh/server/jobs');
    const missing = [];
    for (const part of ['database', 'sign-in'])
      missing.push(await import('@vyoh/server/' + part).catch(({ code }) => code));
    console.log(JSON.stringify({ statusCode, body, answers, missing, repeat: typeof repeat }));
  `);

  expect(JSON.parse(said)).toEqual({
    statusCode: 200,
    body: '{"status":"ok","commit":"abc","deployNumber":3}',
    answers: ['200'],
    missing: ['ERR_MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'],
    repeat: 'function',
  });
});
