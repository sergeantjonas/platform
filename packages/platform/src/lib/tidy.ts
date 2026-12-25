import { CheckFailed } from './run.ts';

export type Json = { [key: string]: unknown };

const COMPONENTS = '#/components/schemas/';
const PARTS = '#/$defs/';

/** Holds the place of a schema while swagger describes a route, and says which one. */
export const PLACE = 'x-schema';
/** The parameters of a route, which swagger only passes on. */
export const PARAMETERS = 'x-parameters';

type Holder = Json & { schema?: Json };
type Operation = Json & {
  [PARAMETERS]?: Holder[];
  parameters?: Holder[];
  requestBody?: { content?: Record<string, Holder> };
  responses?: Record<string, { content?: Record<string, Holder> }>;
};

/**
 * Puts the schemas in what swagger wrote about the routes. swagger never sees
 * them, because it drops the parts of a schema that has a name. The outcome
 * depends on nothing but the routes, so not on the order they were added in.
 */
export function tidy(document: Json, schemas: Json[]): Json {
  const shared: Json = {};
  const paths = sorted(document.paths as Json).map(([path, methods]) => {
    const operations = sorted(methods as Json).map(([method, described]) => {
      const { [PARAMETERS]: own = [], ...operation } = described as Operation;
      // swagger makes up the ones in the address when a route does not describe them.
      const made = (operation.parameters ?? []).filter(
        ({ name }) => !own.some((one) => one.in === 'path' && one.name === name),
      );
      const parameters = [...own, ...made];
      if (parameters.length > 0) operation.parameters = parameters;

      const place = `${method}${path}`.replace(/[^\w-]+/g, '.');
      const fill = (holder: Holder, name: string) => {
        const schema = schemas[Number(holder.schema?.[PLACE])];
        if (schema !== undefined) holder.schema = settle(schema, `${place}.${name}`, shared);
      };
      for (const parameter of parameters) fill(parameter, String(parameter.name));
      for (const media of Object.values(operation.requestBody?.content ?? {})) fill(media, 'body');
      for (const [status, answer] of Object.entries(operation.responses ?? {})) {
        for (const media of Object.values(answer.content ?? {})) fill(media, status);
      }
      return [method, operation];
    });
    return [path, Object.fromEntries(operations)];
  });
  const { components: _, ...rest } = document;
  const hasShared = Object.keys(shared).length > 0;
  return {
    ...rest,
    paths: Object.fromEntries(paths),
    ...(hasShared && { components: { schemas: Object.fromEntries(sorted(shared)) } }),
  };
}

/**
 * A schema can point into itself: at a part with a name, or at the whole when it
 * repeats itself. In the file those would point into the file. So what is pointed
 * at moves to `components`, where OpenAPI keeps such parts.
 */
function settle(root: Json, place: string, shared: Json): Json {
  const parts = (root.$defs ?? {}) as Json;
  const moved: Json = {};
  const move = (name: string, schema: unknown, inside: string): string => {
    if (!(name in moved)) {
      moved[name] = {}; // For when it points at itself.
      moved[name] = walk(schema, visitIn(inside));
    }
    return COMPONENTS + name;
  };
  // zod numbers a part without a name, such as `__schema0`, and counts again for
  // every route. So it is called after the schema that it is in, and its turn there.
  const unnamed = new Map<string, string>();
  const nameOf = (part: string, inside: string) => {
    if (!part.startsWith('__')) return part;
    const key = `${inside} ${part}`;
    const turn = [...unnamed.keys()].filter((one) => one.startsWith(`${inside} `)).length + 1;
    const name = unnamed.get(key) ?? `${inside}.part${turn}`;
    unnamed.set(key, name);
    return name;
  };
  const visitIn = (inside: string) => (schema: Json) => {
    const { $defs, ...own } = schema;
    const target = own.$ref;
    if (typeof target !== 'string') return neutral(own);
    if (target === '#') return { ...own, $ref: move(place, root, place) };
    const part = target.startsWith(PARTS) ? target.slice(PARTS.length) : '';
    if (!(part in parts)) {
      throw new CheckFailed(
        `the schema of ${place} points at "${target}", which is not in that schema. Put it in there.`,
      );
    }
    const name = nameOf(part, inside);
    return { ...own, $ref: move(name, parts[part], name === part ? part : inside) };
  };
  const settled = walk(root, visitIn(place)) as Json;
  for (const [name, schema] of Object.entries(moved)) {
    if (name in shared && JSON.stringify(shared[name]) !== JSON.stringify(schema)) {
      throw new CheckFailed(`two schemas are called "${name}". Give one of them another name.`);
    }
    shared[name] = schema;
  }
  return place in moved ? { $ref: COMPONENTS + place } : settled;
}

const NOTES = ['title', 'description', 'default', 'deprecated', 'x-sunset'];

/**
 * Gives a rule one form, because the same rule can be written in several. A
 * change of library would otherwise look like a breaking change. So would an
 * innocent change: zod writes a text that can be null in another way once it
 * gets a limit, and a single value in another way than two.
 *
 * The contracts of all projects are written in these forms. Choosing another one
 * looks like a breaking change in each of them.
 */
function neutral(schema: Json): Json {
  const { $schema, ...same } = schema;
  if ('format' in same) delete same.pattern;
  if (same.minimum === Number.MIN_SAFE_INTEGER) delete same.minimum;
  if (same.maximum === Number.MAX_SAFE_INTEGER) delete same.maximum;
  if ('const' in same) {
    if (typeof same.const !== 'object') same.type ??= typeof same.const;
    same.enum = [same.const];
    delete same.const;
  }
  const { type, ...rest } = same;
  if (Array.isArray(type) && Object.keys(rest).every((key) => NOTES.includes(key))) {
    return { anyOf: type.map((one) => ({ type: one })), ...rest };
  }
  return same;
}

/** Keywords with a value that is not a schema, although it can look like one. */
const DATA = ['default', 'enum', 'examples', 'example'];
/** Keywords with a schema per name. Such a name can look like a keyword. */
const BY_NAME = ['properties', 'patternProperties', '$defs', 'dependentSchemas'];

/** Passes every schema inside this one to `visit`, from the outside in. */
function walk(node: unknown, visit: (schema: Json) => Json): unknown {
  if (Array.isArray(node)) return node.map((one) => walk(one, visit));
  if (typeof node !== 'object' || node === null) return node;
  return mapValues(visit(node as Json), (value, key) => {
    if (DATA.includes(key)) return value;
    if (BY_NAME.includes(key)) return mapValues(value as Json, (one) => walk(one, visit));
    return walk(value, visit);
  });
}

function mapValues(object: Json, change: (value: unknown, key: string) => unknown): Json {
  return Object.fromEntries(
    Object.entries(object).map(([key, value]) => [key, change(value, key)]),
  );
}

const sorted = (object: Json) => Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1));
