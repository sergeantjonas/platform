import { type ParseError, parse, printParseErrorCode } from 'jsonc-parser';
import * as z from 'zod';
import { PROJECT_FILE } from './clone.ts';
import { DATABASE } from './database.ts';
import { MOST, USUAL } from './needs.ts';
import { CheckFailed } from './run.ts';
import { SECRET_NAME } from './secrets.ts';

export { PROJECT_FILE };

/** The rule ends the sentence "It has to be …", here and in the editor. */
const text = (rule: string, pattern: RegExp) =>
  z
    .string(rule)
    .regex(pattern, rule)
    .meta({ patternErrorMessage: `It has to be ${rule}.` });

const number = (rule: string, least: number, most: number) =>
  z.number(rule).min(least, rule).max(most, rule);
const MEMORY = `a whole number of MB from 64 to ${MOST.memory}`;
const CORES = `a number of cores from 0.25 to ${MOST.cpus}`;
const SECRETS =
  'names in capitals, each with an example, such as { "API_KEY": "example" }. The names that the platform uses itself, such as PORT, are taken';

/**
 * The rules of the project file. `project.schema.json`, which the editor uses,
 * is written from them when this package is built.
 */
export const projectFileSchema = z.strictObject({
  $schema: z.string('the path of project.schema.json').optional(),
  name: text(
    'made of a-z, 0-9 and single dashes, such as "hello"',
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
  ).describe('What the folder, the image and the container are called.'),
  address: text(
    // The certificate and the nginx entry of all projects cover no other. vyoh.gg
    // itself has its own.
    'one name directly under vyoh.gg, or vyoh.gg itself, in lower case and without https:// or a path, such as "hello.vyoh.gg"',
    /^([a-z0-9]+(-[a-z0-9]+)*\.)?vyoh\.gg$/,
  ).describe('Where the project is online.'),
  audience: z
    .enum(['users', 'me'], '"users", or "me" for a personal tool')
    .describe('Who it is for. A project for "me" is behind a password.'),
  database: z
    .enum([DATABASE], `"${DATABASE}", or left out for a project without a database`)
    .optional()
    .describe('The database it gets, with the major version. Left out: none.'),
  memory: number(MEMORY, 64, MOST.memory)
    .int(MEMORY)
    .optional()
    .describe(`The memory its container gets, in MB. Left out: ${USUAL.memory}.`),
  cpus: number(CORES, 0.25, MOST.cpus)
    .optional()
    .describe(`How many cores its container can use. Left out: ${USUAL.cpus}.`),
  secrets: z
    .record(z.string().regex(SECRET_NAME, SECRETS), z.string(SECRETS).min(1, SECRETS), SECRETS)
    .optional()
    .describe(
      'The secrets it gets as environment variables, each with an example for the laptop and the tests. `pnpm platform secret <NAME>` gives the server the real one.',
    ),
});

export type ProjectFile = z.infer<typeof projectFileSchema>;

/** Reads the text of a project file, and fails with everything there is to fix. */
export function parseProjectFile(content: string): ProjectFile {
  const errors: ParseError[] = [];
  const file: unknown = parse(content, errors, { allowTrailingComma: true });
  const [error] = errors;
  if (error !== undefined) {
    const line = content.slice(0, error.offset).split('\n').length;
    throw new CheckFailed(
      `${PROJECT_FILE} is not valid JSON with comments: ${printParseErrorCode(error.error)} on line ${line}.`,
    );
  }
  const result = projectFileSchema.safeParse(file, { reportInput: true });
  if (result.success) return result.data;
  const mistakes = result.error.issues.flatMap(describe);
  throw new CheckFailed(`${PROJECT_FILE} has to be corrected:\n  ${mistakes.join('\n  ')}`);
}

/** What is wrong with the value of one field, in the same words as above. */
export function mistakesIn(field: keyof ProjectFile, value: unknown): string[] {
  const result = projectFileSchema.safeParse({ [field]: value }, { reportInput: true });
  const issues = result.error?.issues ?? [];
  return issues.filter((issue) => issue.path[0] === field).flatMap(describe);
}

function describe(issue: z.core.$ZodIssue): string | string[] {
  if (issue.code === 'unrecognized_keys') {
    const known = Object.keys(projectFileSchema.shape).join(', ');
    return issue.keys.map((key) => `"${key}" is not a field. The fields are ${known}.`);
  }
  const [field, name] = issue.path;
  if (field === undefined) return 'It has to be one object, between { and }.';
  // Without what is there: that can be a real secret, and this ends up in a public
  // log. Also when someone wrote it in the place of the name.
  if (field === 'secrets') {
    const isName = typeof name === 'string' && /^[A-Z][A-Z0-9_]*$/.test(name);
    return `"secrets"${isName ? ` has a mistake at "${name}". It` : ''} has to be ${SECRETS}.`;
  }
  if (issue.input === undefined)
    return `"${String(field)}" is missing. It has to be ${issue.message}.`;
  return `"${String(field)}" is ${JSON.stringify(issue.input)}. It has to be ${issue.message}.`;
}
