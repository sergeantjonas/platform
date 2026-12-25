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
export function useSchemas(
  app: FastifyInstance,
  convert: ToJsonSchema,
): (schema: unknown) => unknown {
  const toJsonSchema = (schema: unknown): unknown => {
    if (!isStandard(schema)) return schema;
    // A copy, because what zod returns also passes for a schema of zod, by a
    // hidden property. It would then be converted a second time.
    return { ...convert(schema as never) };
  };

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
        convertAnswer(answer, toJsonSchema),
      ]);
      route.schema = { ...schema, response: Object.fromEntries(answers) };
    }
  });

  return toJsonSchema;
}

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
    const said = result.issues.slice(0, MOST_ISSUES).map((issue) => {
      const path = (issue.path ?? []).map((part) => (typeof part === 'object' ? part.key : part));
      return `${[httpPart, ...path].join('.')}: ${issue.message}`;
    });
    return { error: new Error(said.join('; ')) };
  };
};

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
