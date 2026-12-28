/** One thing that is wrong with a request. The page shows it beside its field. */
export type Issue = {
  /** Which part of the request, in the words of OpenAPI. */
  in: 'body' | 'query' | 'path' | 'header';
  /** The way to the field: `['guests', 0, 'name']`. Empty for the whole. */
  path: readonly (string | number)[];
  message: string;
};

/** As JSON Schema, for a route that describes its own refusals. */
export const issuesSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      in: { type: 'string' },
      path: { type: 'array', items: { type: ['string', 'integer'] } },
      message: { type: 'string' },
    },
    required: ['in', 'path', 'message'],
  },
};

/**
 * Says no to a request, with a status from 400 to 499. Its text and its issues are for
 * whoever asked, so they hold nothing that is not for them.
 */
export class Refusal extends Error {
  override readonly name = 'Refusal';
  readonly statusCode: number;
  readonly issues: readonly Issue[];
  constructor(statusCode: number, message: string, issues: readonly Issue[] = []) {
    // The server would keep the text of any other to itself, without a word.
    if (!(statusCode >= 400 && statusCode < 500)) {
      throw new RangeError(`A refusal has a status from 400 to 499, and not ${statusCode}.`);
    }
    super(message);
    this.statusCode = statusCode;
    this.issues = issues;
  }
}
