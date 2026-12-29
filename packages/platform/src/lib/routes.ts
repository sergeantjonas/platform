import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import swagger, { type SwaggerTransform } from '@fastify/swagger';
import type { AppOptions, Contract, Server } from '@vyoh/server';
import { readProject } from './project.ts';
import { CheckFailed } from './run.ts';
import { type Json, PARAMETERS, PLACE, tidy } from './tidy.ts';

export const CONTRACT_FILE = 'contract.json';

// The same in every project, so nothing has to say where the routes are.
const APP = 'src/server/app.ts';

/**
 * Whether the project has a contract. One without the file of the routes and without a
 * contract has none, such as a project with a server of its own that nobody else uses.
 */
export const hasContract = () => existsSync(APP) || existsSync(CONTRACT_FILE);

/**
 * Starts the project's app without listening, and describes the routes that say
 * who uses them. Returns the text of the contract, and the routes in it.
 */
export async function readRoutes(): Promise<{ file: string; routes: string[] }> {
  const { name, examples } = readProject();
  // The app can read its secrets as soon as it is imported.
  Object.assign(process.env, examples);
  const schemas: Json[] = [];
  const app = await startApp(name, schemas);
  try {
    const document = tidy(app.swagger() as Json, schemas);
    const paths = Object.entries(document.paths as Record<string, Json>);
    const routes = paths.flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
    );
    return { file: `${JSON.stringify(document, null, 2)}\n`, routes };
  } finally {
    await app.close();
  }
}

async function startApp(name: string, schemas: Json[]): Promise<Server> {
  if (!existsSync(APP)) {
    throw new CheckFailed(`there is no ${APP}. It has to export buildApp(options).`);
  }
  const options: AppOptions = {
    logger: false,
    beforeRoutes: (app, toJsonSchema) => {
      app.register(swagger, {
        openapi: {
          openapi: '3.1.0',
          info: {
            title: name,
            description: 'Written by `pnpm platform contract`. Change the routes, not this file.',
            // OpenAPI asks for one. What is in the file only ever grows.
            version: '1',
          },
        },
        transform: describeWith(toJsonSchema, schemas),
      });
    },
  };
  let app: Server;
  try {
    const { buildApp } = await import(pathToFileURL(resolve(APP)).href);
    app = await buildApp(options);
    await app.ready();
  } catch (error) {
    throw new CheckFailed(`${APP} does not give an app that starts:\n${inspect(error)}`);
  }
  if (!app.hasDecorator('swagger')) {
    throw new CheckFailed(`buildApp in ${APP} has to pass its options on to createServer.`);
  }
  return app;
}

/** Describes a route for swagger, and keeps its schemas apart in `schemas`. */
function describeWith(
  toJsonSchema: (schema: unknown) => unknown,
  schemas: Json[],
): SwaggerTransform {
  const keep = (schema: Json): Json => ({
    [PLACE]: schemas.push(schema) - 1,
    // From these, swagger knows what to say about an answer and whether it has a body.
    ...(schema.type === 'null' && { type: 'null' }),
    ...(schema.description !== undefined && { description: schema.description }),
  });
  const keepBody = (body: Json): Json => {
    if (typeof body.content !== 'object' || body.content === null) return keep(body);
    const content = Object.entries(body.content as Record<string, { schema: Json }>);
    const kept = content.map(([type, media]) => [type, { ...media, schema: keep(media.schema) }]);
    return { ...body, content: Object.fromEntries(kept) };
  };

  return ({ schema, url, route }) => {
    const contract: Contract | undefined = route.config?.contract;
    // A route without any schema has none here either, whatever the types say.
    if (contract === undefined) return { url, schema: { ...schema, hide: true } };

    const name = `${route.method} ${url}`;
    // The answers are JSON Schema already.
    const answers = Object.entries((schema?.response ?? {}) as Record<string, Json>);
    if (answers.length === 0) {
      throw new CheckFailed(
        `${name} says who uses it, and has no schema for its answer. Add one under schema.response.`,
      );
    }
    const convert = (part: 'body' | 'querystring' | 'params' | 'headers'): Json | undefined => {
      if (schema[part] === undefined) return undefined;
      try {
        return toJsonSchema(schema[part]) as Json;
      } catch (error) {
        const reason = (error as Error).message;
        throw new CheckFailed(`the ${part} of ${name} cannot be described: ${reason}`);
      }
    };
    const parametersOf = (part: 'querystring' | 'params' | 'headers', place: string): Json[] => {
      const whole = convert(part);
      if (whole === undefined) return [];
      const parts = (whole.$defs ?? {}) as Record<string, Json>;
      const { properties, required = [] } =
        parts[String(whole.$ref).replace('#/$defs/', '')] ?? whole;
      if (properties === undefined) {
        throw new CheckFailed(
          `the ${part} of ${name} has to be one object, with a field for each.`,
        );
      }
      return Object.entries(properties as Record<string, Json>).map(([field, one]) => ({
        name: field,
        in: place,
        required: place === 'path' || (required as string[]).includes(field),
        // A tool looks for these here, and not in the schema.
        ...(one.description !== undefined && { description: one.description }),
        ...(one.deprecated !== undefined && { deprecated: one.deprecated }),
        ...(one['x-sunset'] !== undefined && { 'x-sunset': one['x-sunset'] }),
        schema: keep({ ...one, $defs: parts }),
      }));
    };

    const { querystring, params, headers, ...rest } = schema;
    const body = convert('body');
    const described: Json = {
      ...rest,
      ...(body && { body: keepBody(body) }),
      response: Object.fromEntries(answers.map(([status, answer]) => [status, keepBody(answer)])),
      [PARAMETERS]: [
        ...parametersOf('params', 'path'),
        ...parametersOf('querystring', 'query'),
        ...parametersOf('headers', 'header'),
      ],
      'x-users': contract.users,
      'x-expect': contract.expect,
      'x-when-down': contract.whenDown,
    };
    return { url, schema: described };
  };
}
