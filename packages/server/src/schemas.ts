import type { StandardSchemaV1 } from '@standard-schema/spec';
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifySchemaCompiler,
  FastifyTypeProvider,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
} from 'fastify';

import { type Issue, issuesSchema, Refusal } from './refusal.ts';

/** What a route that others use says besides the shape of its data: all three, or none. */
export type Contract = {
  /** Who uses it. */
  users: [string, ...string[]];
  /** How often to expect the data. */
  expect: string;
  /** What a caller does when it is down. */
  whenDown: string;
};

declare module 'fastify' {
  interface FastifyContextConfig {
    contract?: Contract;
    /** Why a page of another site may send a change here. Without a reason it may not. */
    fromOtherSites?: string;
  }
  interface FastifySchema {
    /** Says in the contract that this route will go. Only then may it be removed. */
    deprecated?: boolean;
  }
}

/** Gives a handler the types of its route's schemas, from any library that follows Standard Schema. */
export interface SchemaTypes extends FastifyTypeProvider {
  validator: this['schema'] extends StandardSchemaV1
    ? StandardSchemaV1.InferOutput<this['schema']>
    : unknown;
  serializer: this['schema'] extends StandardSchemaV1
    ? StandardSchemaV1.InferInput<this['schema']>
    : unknown;
}

/** The app that `createServer` makes, and that a project's plugins get. */
export type Server = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  SchemaTypes
>;

/**
 * Writes one of the project's schemas as JSON Schema. Standard Schema has no
 * way to do that, so the project passes the function of its own library.
 */
export type ToJsonSchema = (schema: never) => object;

type PerContentType = { content: Record<string, { schema: unknown }> };

// A refused list of a million wrong values would otherwise be answered with a million messages.
const MOST_ISSUES = 10;

/**
 * Holds every route to its schemas: a request that does not fit is refused, and
 * an answer is sent by Fastify's own serializer, without the fields its schema
 * does not have. A route with plain JSON Schema stays as Fastify handles it.
 *
 * Returns the project's converter, for whoever reads the routes. It leaves
 * plain JSON Schema as it is.
 */
export function addSchemas(
  app: FastifyInstance,
  convert: ToJsonSchema,
): (schema: unknown) => unknown {
  const toJsonSchema = (schema: unknown): unknown => {
    if (!isStandard(schema)) return schema;
    // A copy, because what zod returns also passes for a schema of zod, by a
    // hidden property. It would then be converted a second time.
    return { ...convert(schema as never) };
  };

  const toRefusalSchema = (schema: unknown) => withIssues(toJsonSchema(schema));

  app.addHook('onRoute', (route) => {
    const { schema, method, url } = route;
    if (schema === undefined) return;
    const { body, querystring, params, headers, response } = schema;
    // Fastify would hand a body of any other type to the handler unchecked.
    if (isPerContentType(body) && Object.values(body.content).some((of) => isStandard(of.schema))) {
      throw new Error(`Give the body of ${method} ${url} one schema, not one per content type.`);
    }
    if ([body, querystring, params, headers].some(isStandard)) {
      route.validatorCompiler ??= checkRequest;
    }
    if (response) {
      const answers = Object.entries(response).map(([status, answer]) => [
        status,
        convertAnswer(answer, /^(4|default$)/.test(status) ? toRefusalSchema : toJsonSchema),
      ]);
      route.schema = { ...schema, response: Object.fromEntries(answers) };
    }
  });

  return toJsonSchema;
}

/** What Fastify calls the parts of a request, and what an issue calls them. */
const PARTS: Record<string, Issue['in']> = {
  body: 'body',
  querystring: 'query',
  params: 'path',
  headers: 'header',
};

const checkRequest: FastifySchemaCompiler<unknown> = ({ schema, method, url, httpPart }) => {
  if (!isStandard(schema)) {
    throw new Error(
      `${method} ${url} has a plain JSON Schema for its ${httpPart}, and a schema of a library for another part. Use one kind for the whole request.`,
    );
  }
  return (data: unknown) => {
    const result = schema['~standard'].validate(data);
    // Fastify would take a promise for a yes, and let everything through. Not
    // every library answers with the promise that is built in.
    if ('then' in result) {
      throw new Error(
        `The schema for the ${httpPart} of ${method} ${url} may not be asynchronous.`,
      );
    }
    if (result.issues === undefined) return { value: result.value };
    const issues = result.issues.slice(0, MOST_ISSUES).map(
      ({ path = [], message }): Issue => ({
        in: PARTS[httpPart ?? ''] ?? 'body',
        // JSON has no symbols, and a key that is one is in no request either.
        path: path
          .map((part) => (typeof part === 'object' ? part.key : part))
          .map((key) => (typeof key === 'number' ? key : String(key))),
        message,
      }),
    );
    const said = issues.map(({ path, message }) => `${[httpPart, ...path].join('.')}: ${message}`);
    return { error: new Refusal(400, said.join('; '), issues) };
  };
};

/** The serializer leaves out what a schema does not name, and a refusal would lose its issues. */
function withIssues(schema: unknown): unknown {
  const { type, properties } = Object(schema) as { type?: unknown; properties?: object };
  if (type !== 'object' || properties === undefined || 'issues' in properties) return schema;
  return { ...Object(schema), properties: { ...properties, issues: issuesSchema } };
}

function convertAnswer(answer: unknown, toJsonSchema: (schema: unknown) => unknown): unknown {
  if (!isPerContentType(answer)) return toJsonSchema(answer);
  const content = Object.entries(answer.content).map(([type, media]) => [
    type,
    { ...media, schema: toJsonSchema(media.schema) },
  ]);
  return { ...answer, content: Object.fromEntries(content) };
}

/** Fastify also takes a schema per content type. */
function isPerContentType(part: unknown): part is PerContentType {
  return typeof part === 'object' && part !== null && 'content' in part && !isStandard(part);
}

function isStandard(schema: unknown): schema is StandardSchemaV1 {
  // In some libraries, such as arktype, a schema is a function.
  const canHold = typeof schema === 'object' || typeof schema === 'function';
  return canHold && schema !== null && '~standard' in schema;
}
