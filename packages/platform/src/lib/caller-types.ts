import { type Contract, copyFile, usedBy } from './copies.ts';
import { CheckFailed } from './run.ts';
import type { Json } from './tidy.ts';

type Media = { content?: Record<string, { schema?: Json }> };
type Operation = {
  parameters?: { name: string; in: string; required?: boolean; schema?: Json }[];
  requestBody?: Media;
  responses?: Record<string, Media>;
};

/** Where a parameter goes, and what that is called in the code of a route. */
const PLACES = { path: 'params', query: 'querystring', header: 'headers' };

/**
 * The types of what a project uses of a contract, in one interface with a field
 * for each route: `Notes['GET /api/notes'][200]` is what the project `notes` answers there.
 */
export async function typesOf(owner: string, contract: Contract, project: string): Promise<string> {
  // Loaded here, because most projects use no contract of another one.
  const { compile } = await import('json-schema-to-typescript');
  const { routes, contract: used } = usedBy(project, contract);
  const components = used.components as { schemas?: Json } | undefined;
  try {
    const whole = {
      ...object(routes.map(({ name, operation }) => [name, partsOf(operation as Operation)])),
      $defs: components?.schemas ?? {},
    };
    return await compile(JSON.parse(JSON.stringify(whole), forGenerator), owner, {
      bannerComment: `// Written by \`pnpm platform contract\` from ${copyFile(owner)}.\n// \`pnpm platform contract take ${owner}\` brings what ${owner} has now, so change neither.`,
      // Without this, a field that is gone would still be there, as unknown.
      additionalProperties: false,
      // Prettier would write another text once it has a new version.
      format: false,
      $refOptions: { resolve: { external: false } },
    });
  } catch (error) {
    throw new CheckFailed(
      `no types can be made from the contract of ${owner}: ${(error as Error).message}`,
    );
  }
}

/** Words of the generator's own, which it writes as code. The server can load that file. */
const CODE = ['tsType', 'tsEnumNames'];

/** Makes of a schema in a contract what the generator can have. */
function forGenerator(key: string, value: unknown): unknown {
  // It gives a part a type with its own name when that is under `$defs`.
  if (key === '$ref' && typeof value === 'string') {
    return value.replace('#/components/schemas/', '#/$defs/');
  }
  // A field of an answer can have such a name, and then has a schema here.
  const isSchema = typeof value === 'object' && value !== null && !Array.isArray(value);
  return CODE.includes(key) && !isSchema ? undefined : value;
}

/** What goes into a route and what comes out, as one object: the answers by their status. */
function partsOf({ parameters = [], requestBody, responses = {} }: Operation): Json {
  const parts: [string, Json][] = [];
  for (const [status, answer] of Object.entries(responses)) {
    const schema = schemaIn(answer);
    if (schema !== undefined) parts.push([status, schema]);
  }
  const body = requestBody && schemaIn(requestBody);
  if (body !== undefined) parts.push(['body', body]);
  for (const [place, name] of Object.entries(PLACES)) {
    const there = parameters.filter((parameter) => parameter.in === place);
    if (there.length === 0) continue;
    const required = there.filter((parameter) => parameter.required).map(({ name }) => name);
    parts.push([
      name,
      object(
        there.map((one) => [one.name, one.schema ?? {}]),
        required,
      ),
    ]);
  }
  return object(parts);
}

const schemaIn = ({ content = {} }: Media) =>
  (content['application/json'] ?? Object.values(content)[0])?.schema;

const object = (fields: [string, Json][], required = fields.map(([name]) => name)): Json => ({
  type: 'object',
  properties: Object.fromEntries(fields),
  required,
});
