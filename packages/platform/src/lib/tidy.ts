import { isDeepStrictEqual } from 'node:util';
import { CheckFailed } from './run.ts';

export type Json = { [key: string]: unknown };

const COMPONENTS = '#/components/schemas/';
const PARTS = '#/$defs/';
const WHOLE = '#';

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
 * A schema can point into itself: at a part with a name, or at something without
 * one that repeats itself. In the file those would point into the file. So what
 * is pointed at moves to `components`, where OpenAPI keeps such parts.
 *
 * Where a schema points depends on the route it is used on, because zod cuts a
 * loop where it comes in. So what has no name is first written out in place, and
 * moves only when it turns out to contain itself. It is then called after the
 * schema with a name that it is in, which so gets the same content on every route.
 */
function settle(root: Json, place: string, shared: Json): Json {
  const parts: Json = { ...(root.$defs as Json | undefined), [WHOLE]: root };
  const moved: Json = {};

  /** Settles a part, and everything in it up to the next part with a name. */
  const settlePart = (first: string, inside: string): Json => {
    const loops = new Map<string, string>();
    const open = new Set<string>();
    const writeOut = (part: string): Json => {
      if (open.has(part) && !loops.has(part)) loops.set(part, `${inside}.part${loops.size + 1}`);
      const known = loops.get(part);
      if (known !== undefined) return { $ref: COMPONENTS + known };
      open.add(part);
      const schema = walk(parts[part], follow) as Json;
      open.delete(part);
      const name = loops.get(part);
      if (name === undefined) return schema;
      moved[name] = schema;
      return { $ref: COMPONENTS + name };
    };
    const follow = ({ $ref, ...marks }: Json): Json => {
      const part = String($ref).replace(PARTS, '');
      if (!Object.hasOwn(parts, part)) {
        throw new CheckFailed(
          `the schema of ${place} points at "${$ref}", which is not in that schema. Put it in there.`,
        );
      }
      // zod calls a part without a name `__schema0`, and counts again for every route.
      if (part === WHOLE || part.startsWith('__')) return { ...writeOut(part), ...marks };
      if (!Object.hasOwn(moved, part)) {
        moved[part] = {}; // For when it points at itself.
        moved[part] = settlePart(part, part);
      }
      return { $ref: COMPONENTS + part, ...marks };
    };
    return writeOut(first);
  };

  const settled = settlePart(WHOLE, place);
  for (const [name, schema] of Object.entries(moved)) {
    // Not as text: zod puts a description in another place where it points at a schema.
    if (Object.hasOwn(shared, name) && !isDeepStrictEqual(shared[name], schema)) {
      throw new CheckFailed(
        `two schemas are called "${name}". Give one of them another name. If they are the same one, give a name to the part of it that repeats itself.`,
      );
    }
    shared[name] = schema;
  }
  return settled;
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
  const same = { ...schema };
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
const BY_NAME = ['properties', 'patternProperties', 'dependentSchemas'];

/** Writes every schema inside this one in its one form, and asks `follow` where one points. */
function walk(node: unknown, follow: (schema: Json) => Json): unknown {
  if (Array.isArray(node)) return node.map((one) => walk(one, follow));
  if (typeof node !== 'object' || node === null) return node;
  const { $defs, $schema, ...schema } = node as Json;
  if (typeof schema.$ref === 'string') return follow(schema);
  return mapValues(neutral(schema), (value, key) => {
    if (DATA.includes(key)) return value;
    if (BY_NAME.includes(key)) return mapValues(value as Json, (one) => walk(one, follow));
    return walk(value, follow);
  });
}

function mapValues(object: Json, change: (value: unknown, key: string) => unknown): Json {
  return Object.fromEntries(
    Object.entries(object).map(([key, value]) => [key, change(value, key)]),
  );
}

const sorted = (object: Json) => Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1));
