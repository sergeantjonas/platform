import { expect, test } from 'vitest';
import { newProject, verifyOnGitHub } from './contract-project.ts';

const route = (answer: string, rest = '') =>
  `api.get('/notes', { config, schema: { response: { 200: ${answer} }, ${rest} } }, async () => ({}));`;
const LOSES_TITLE = /GET \/api\/notes: removed the required property `title`/;

test('the file holds /health and the routes that say who uses them', () => {
  const project = newProject();
  project.writeRoutes(`
    api.get('/page', { schema: { querystring: z.object({ at: z.date() }) } }, async () => '');
    ${route('z.object({ title: z.string(), at: z.iso.datetime(), count: z.int() })')}`);
  expect(project.platform('contract')).toEqual({
    status: 0,
    output: 'Wrote contract.json, with GET /api/notes, GET /health.\n',
  });

  const { openapi, paths } = project.contract();
  expect(openapi).toBe('3.1.0');
  expect(paths['/api/notes'].get).toMatchObject({
    'x-users': ['console'],
    'x-expect': 'when its page opens',
    'x-when-down': 'shows nothing',
  });
  expect(paths['/api/notes'].get.responses['200'].content['application/json'].schema).toEqual({
    type: 'object',
    properties: {
      title: { type: 'string' },
      at: { type: 'string', format: 'date-time' },
      count: { type: 'integer' },
    },
    required: ['title', 'at', 'count'],
  });
  expect(paths['/health'].get['x-users']).toContain('platform deploy');
});

test('another library or another order of the routes gives the same file', () => {
  const project = newProject();
  const notes = (body: string, answer: string) =>
    `api.post('/notes', { config, schema: { body: ${body}, response: { 200: ${answer} } } }, async () => ({}));`;
  const other = `api.get('/a', { config, schema: { response: { 200: z.string() } } }, async () => '');`;
  const zod = notes(
    'z.object({ title: z.string(), size: z.int() })',
    `z.object({ at: z.iso.datetime(), by: z.nullable(z.string()), kind: z.literal('note') })`,
  );
  const valibot = notes(
    'v.object({ title: v.string(), size: v.pipe(v.number(), v.integer()) })',
    `v.object({ at: v.pipe(v.string(), v.isoTimestamp()), by: v.nullable(v.string()), kind: v.literal('note') })`,
  );
  project.writeRoutes(zod + other);
  project.commit();

  project.writeRoutes(other + valibot);
  expect(project.platform('verify', 'contract')).toMatchObject({ status: 0 });
});

test('verify refuses a renamed field and accepts a new one', () => {
  const project = newProject();
  project.writeRoutes(route('z.object({ title: z.string() })'));
  project.commit();

  project.writeRoutes(route('z.object({ title: z.string(), author: z.string() })'));
  expect(project.platform('verify', 'contract')).toEqual({
    status: 1,
    output: expect.stringContaining('does not fit the routes. Run `pnpm platform contract`'),
  });
  project.platform('contract');
  expect(project.platform('verify', 'contract')).toMatchObject({ status: 0 });

  project.writeRoutes(route('z.object({ name: z.string() })'));
  project.platform('contract');
  expect(project.platform('verify', 'contract')).toEqual({
    status: 1,
    output: expect.stringMatching(LOSES_TITLE),
  });
});

test('what is marked as deprecated can go in the next merge', () => {
  const project = newProject();
  const before = (mark: string) => `
    const author = z.object({ name: z.string() }).register(z.globalRegistry, { id: 'Author' });
    api.get('/old', { config, schema: { ${mark && 'deprecated: true,'} response: { 200: z.string() } } }, async () => '');
    api.post('/notes', { config, schema: {
      querystring: z.object({ sort: z.optional(${mark}(z.string())) }),
      body: z.object({ title: z.string(), tag: z.optional(${mark}(z.string())) }),
      response: { 200: z.object({ id: z.string(), title: ${mark}(z.string()), by: ${mark}(z.nullable(author)) }) },
    } }, async () => ({}));`;
  const after = `api.post('/notes', { config, schema: {
      body: z.object({ title: z.string() }), response: { 200: z.object({ id: z.string() }) },
    } }, async () => ({}));`;
  project.writeRoutes(before(''));
  project.commit();

  project.writeRoutes(after);
  project.platform('contract');
  const refused = project.platform('verify', 'contract');
  expect(refused.status).toBe(1);
  // A caller that sends the last two would lose them without a word.
  for (const lost of [
    'API path removed',
    '`title` from the response',
    '`by` from the response',
    '`tag`',
    '`sort`',
  ]) {
    expect(refused.output).toContain(lost);
  }

  project.writeRoutes(before('old'));
  project.commit();
  project.writeRoutes(after);
  project.platform('contract');
  expect(project.platform('verify', 'contract')).toMatchObject({ status: 0 });
});

test('a schema that has a name or repeats itself is compared like any other', () => {
  const project = newProject();
  const routes = (field: string) => `
    const named = (id, schema) => schema.register(z.globalRegistry, { id });
    const author = named('Author', z.object({ ${field}: z.string() }));
    const sort = named('Sort', z.enum(['up', 'down']));
    const comment = z.object({ by: author, get replies() { return z.array(comment); } });
    const thread = named('Thread', z.object({ first: comment }));
    api.get('/threads', { config, schema: {
      response: { 200: z.object({ best: comment, all: z.array(thread) }), 201: thread },
    } }, async () => ({}));
    api.get('/tree', { config, schema: { response: { 200: comment } } }, async () => ({}));
    api.post('/author', { config, schema: {
      querystring: named('Query', z.object({ sort: z.optional(sort) })),
      body: author, response: { 200: author },
    } }, async () => ({}));`;
  project.writeRoutes(routes('name'));
  project.commit();
  const { paths, components } = project.contract();
  expect(Object.keys(components.schemas)).toEqual([
    'Author',
    'Sort',
    'Thread',
    'Thread.part1',
    'get.api.threads.200.part1',
    'get.api.tree.200.part1',
  ]);
  expect(paths['/api/author'].post.parameters).toEqual([
    { name: 'sort', in: 'query', required: false, schema: { $ref: '#/components/schemas/Sort' } },
  ]);
  expect(project.platform('verify', 'contract')).toMatchObject({ status: 0 });

  project.writeRoutes(routes('nick'));
  project.platform('contract');
  const { status, output } = project.platform('verify', 'contract');
  expect(status).toBe(1);
  expect(output).toMatch(/GET \/api\/tree: removed the required property .*name/);
  expect(output).toMatch(/POST \/api\/author: removed the required property `name`/);
});

test('a schema that repeats itself through a named one can be used on every route', () => {
  const project = newProject();
  project.writeRoutes(`
    const author = z.object({
      name: z.string(),
      get posts() { return z.array(post); },
      get last() { return z.optional(post).register(z.globalRegistry, { description: 'The newest.' }); },
    });
    author.register(z.globalRegistry, { id: 'Author' });
    const post = z.object({ title: z.string(), by: author });
    const answer = (path, schema) =>
      api.get(path, { config, schema: { response: { 200: schema } } }, async () => ({}));
    answer('/post', post);
    answer('/posts', z.array(post));
    answer('/author', author);`);
  project.commit();
  expect(Object.keys(project.contract().components.schemas)).toEqual(['Author']);
  expect(project.platform('verify', 'contract')).toMatchObject({ status: 0 });
});

test('a field can be called like a word of JSON Schema', () => {
  const project = newProject();
  const names = ['pattern', 'format', 'minimum', 'enum', 'default', '$ref', '$defs', '$schema'];
  const fields = `z.object({ ${names.map((name) => `${name}: z.string()`).join(', ')} })`;
  project.writeRoutes(
    `api.post('/notes', { config, schema: { querystring: ${fields}, body: ${fields}, response: { 200: ${fields} } } }, async () => ({}));`,
  );
  project.commit();

  const { parameters, requestBody, responses } = project.contract().paths['/api/notes'].post;
  expect(parameters.map(({ name }: { name: string }) => name)).toEqual(names);
  for (const { content } of [requestBody, responses['200']]) {
    expect(content['application/json'].schema).toEqual({
      type: 'object',
      properties: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
      required: names,
    });
  }
  expect(project.platform('verify', 'contract')).toMatchObject({ status: 0 });
});

test('a parameter that takes less than before is a break', () => {
  const project = newProject();
  const routes = (at: string) =>
    route('z.string()', `querystring: z.object({ at: ${at} }), headers: z.object({ at: ${at} })`);
  project.writeRoutes(routes('z.union([z.string(), z.boolean()])'));
  project.commit();

  project.writeRoutes(routes('z.string()'));
  project.platform('contract');
  const { status, output } = project.platform('verify', 'contract');
  expect(status).toBe(1);
  expect(output.match(/GET \/api\/notes: /g)).toHaveLength(2);
});

test('a change that asks less of a caller or promises more is no break', () => {
  const project = newProject();
  const routes = (kind: string, title: string) =>
    `api.post('/notes', { config, schema: {
      body: z.object({ kind: ${kind} }), response: { 200: z.object({ title: z.nullable(${title}) }) },
    } }, async () => ({}));`;
  project.writeRoutes(routes(`z.literal('note')`, 'z.string()'));
  project.commit();

  project.writeRoutes(routes(`z.enum(['note', 'list'])`, 'z.string().check(z.maxLength(80))'));
  project.platform('contract');
  expect(project.platform('verify', 'contract')).toMatchObject({ status: 0 });
});

test('on a laptop, the work is compared with where it left main', () => {
  const project = newProject();
  const [title, both] = [
    'z.object({ title: z.string() })',
    'z.object({ title: z.string(), by: z.string() })',
  ];
  project.writeRoutes(route(title));
  expect(project.platform('contract')).toMatchObject({ status: 0 });
  expect(project.platform('verify', 'contract')).toEqual({
    status: 0,
    output: expect.stringContaining('there is no earlier commit'),
  });
  project.commit();

  project.git('switch', '--quiet', '--create', 'work');
  // Something that main gets in the meantime is not lost by this work.
  project.git('switch', '--quiet', 'main');
  project.writeRoutes(route(both));
  project.commit();
  project.git('switch', '--quiet', 'work');
  expect(project.platform('verify', 'contract')).toMatchObject({ status: 0 });

  // A break that is committed already, and not pushed, still counts.
  project.writeRoutes(route('z.object({ name: z.string() })'));
  project.commit();
  expect(project.platform('verify', 'contract').output).toMatch(LOSES_TITLE);

  project.git('branch', '--quiet', '-D', 'main');
  expect(project.platform('verify', 'contract')).toEqual({
    status: 1,
    output: expect.stringContaining('this clone has no main'),
  });
});

test('on GitHub, a commit is compared with the one before it', () => {
  const project = newProject();
  project.writeRoutes(route('z.object({ title: z.string() })'));
  const first = project.commit();
  expect(verifyOnGitHub(project.folder, first, 1)).toEqual({
    status: 0,
    output: expect.stringContaining('there is no earlier commit'),
  });

  project.writeRoutes(route('z.object({ name: z.string() })'));
  const second = project.commit();
  expect(verifyOnGitHub(project.folder, second, 2)).toEqual({
    status: 1,
    output: expect.stringMatching(LOSES_TITLE),
  });
  // Otherwise the check would switch itself off.
  expect(verifyOnGitHub(project.folder, second, 1)).toEqual({
    status: 1,
    output: expect.stringContaining('fetch-depth: 2'),
  });

  project.git('rm', '--quiet', 'contract.json');
  project.git('commit', '--quiet', '--message', 'no contract');
  const without = project.commit();
  expect(verifyOnGitHub(project.folder, without, 2)).toEqual({
    status: 0,
    output: expect.stringContaining('had no contract.json'),
  });
});

test('something that the app leaves running does not hold up the command', () => {
  const project = newProject();
  project.writeRoutes(`setInterval(() => {}, 60_000); ${route('z.string()')}`);
  expect(project.platform('contract')).toMatchObject({ status: 0 });
});

test('routes that cannot be described say what to do', () => {
  const project = newProject();
  const failure = () => project.platform('contract').output;
  expect(failure()).toContain('there is no src/server/app.ts');

  project.writeRoutes(`api.get('/notes', { config }, async () => '');`);
  expect(failure()).toContain('GET /api/notes says who uses it, and has no schema for its answer.');

  project.writeRoutes(route('z.string()', 'querystring: z.object({ at: z.date() })'));
  expect(failure()).toContain('the querystring of GET /api/notes cannot be described: Date cannot');

  project.writeRoutes(route('z.string()', 'querystring: z.union([z.object({}), z.string()])'));
  expect(failure()).toContain('the querystring of GET /api/notes has to be one object');

  project.writeRoutes(`
    const called = (id, schema) => schema.register(z.globalRegistry, { id });
    ${route(`called('Note', z.object({ title: z.string() }))`)}
    api.get('/other', { config, schema: { response: { 200: called('Note', z.string()) } } }, async () => '');`);
  expect(failure()).toContain('two schemas are called "Note"');

  project.writeRoutes(`
    api.addSchema({ $id: 'note', type: 'string' });
    ${route(`{ $ref: 'note#' }`)}`);
  expect(failure()).toContain('the schema of get.api.notes.200 points at "note#"');

  project.writeRoutes(route('z.string()'), '');
  expect(failure()).toContain('has to pass its options on to createServer');

  project.writeRoutes('throw new Error("no database")');
  expect(failure()).toMatch(/does not give an app that starts:\nError: no database\n +at /);
});
