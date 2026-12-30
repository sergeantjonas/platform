import { type ParseError, parse, printParseErrorCode } from 'jsonc-parser';
import * as z from 'zod';
import { PROJECT_FILE } from './clone.ts';
import {
  DATABASE,
  DATABASE_MEMORY,
  LEAST_DATABASE_MEMORY,
  MOST_DATABASE_MEMORY,
  SERVICE,
} from './database.ts';
import { APP, CONTAINER_NAME, MOST, USUAL } from './needs.ts';
import { CheckFailed } from './run.ts';
import { SECRET_NAME } from './secrets.ts';
import { WEB } from './servers.ts';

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
const DATABASE_MB = `a whole number of MB from ${LEAST_DATABASE_MEMORY} to ${MOST_DATABASE_MEMORY}`;
const CORES = `a number of cores from 0.25 to ${MOST.cpus}`;
// Each part is a machine that installs everything again.
const MOST_PARTS = 10;
const PARTS = `a whole number from 2 to ${MOST_PARTS}`;
const SECRETS =
  'names in capitals, each with an example, such as { "API_KEY": "example" }. The names that the platform uses itself, such as PORT, are taken';

const memory = number(MEMORY, 64, MOST.memory)
  .int(MEMORY)
  .optional()
  .describe(`The memory its container gets, in MB. Left out: ${USUAL.memory}.`);
const cpus = number(CORES, 0.25, MOST.cpus)
  .optional()
  .describe(`How many cores its container can use. Left out: ${USUAL.cpus}.`);

/** The step of a deploy that is a container too, beside those of the project. */
const MIGRATION = 'migration';
const TAKEN = [APP, SERVICE, MIGRATION];
const CONTAINERS = `an object with a field for each container, such as { "${WEB}": { "start": "node web.js" }, "api": { "start": "node api.js" } }. A name is made of a-z, 0-9 and single dashes`;
// Compose splits it into words, and starts no shell. It would leave out what comes after
// some of these signs without a word, and fill in what comes after a dollar.
const START =
  'one line with a program and its arguments, such as "node server.js", and without the signs of a shell: ; & | < > $ `';
const OWN_DATABASE = 'true, or left out for a container that does not reach the database';
const OWN_SECRETS = 'a list of names that are under "secrets" at the top';

const containerSchema = z.strictObject(
  {
    start: z
      .string(START)
      .regex(/^(?=.*\S)[^\n\r;&|<>$`]+$/, START)
      .describe('Its command: a program with its arguments, without a shell.'),
    memory,
    cpus,
    database: z
      .boolean(OWN_DATABASE)
      .optional()
      .describe('Whether it reaches the database of the project. Left out: it does not.'),
    secrets: z
      .array(z.string(OWN_SECRETS).regex(SECRET_NAME, OWN_SECRETS), OWN_SECRETS)
      .optional()
      .describe('The names of the secrets that it gets. Left out: none.'),
  },
  CONTAINERS,
);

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
  databaseMemory: number(DATABASE_MB, LEAST_DATABASE_MEMORY, MOST_DATABASE_MEMORY)
    .int(DATABASE_MB)
    .optional()
    .describe(
      `The memory its database gets, in MB. A change restarts the database at the next deploy. Left out: ${DATABASE_MEMORY}.`,
    ),
  memory,
  cpus,
  secrets: z
    .record(z.string().regex(SECRET_NAME, SECRETS), z.string(SECRETS).min(1, SECRETS), SECRETS)
    .optional()
    .describe(
      'The secrets it gets as environment variables, each with an example for the laptop and the tests. `pnpm platform secret <NAME>` gives the server the real one.',
    ),
  containers: z
    .record(z.string().regex(CONTAINER_NAME, CONTAINERS), containerSchema, CONTAINERS)
    .optional()
    // For the editor. `mistakesInContainers` says it here.
    .meta({ minProperties: 2, required: [WEB] })
    .describe(
      `Only for a project with more than one program. One is called "${WEB}", and the address leads to it. They reach each other by name, as in http://api:3000.`,
    ),
  testParts: number(PARTS, 2, MOST_PARTS)
    .int(PARTS)
    .optional()
    .describe(
      'In how many parts the pipeline runs the tests of Vitest, side by side. It then has a job for each, and one for the image. Left out: they are not divided.',
    ),
  pageParts: number(PARTS, 2, MOST_PARTS)
    .int(PARTS)
    .optional()
    .describe(
      'In how many parts the pipeline runs the page tests of Playwright, side by side. Each gets the image that one job built. Left out: they are not divided.',
    ),
});

export type ProjectFile = z.infer<typeof projectFileSchema>;

/** Apart from the rules above, like `mistakesInContainers`. */
function mistakesInDatabase(file: unknown): string[] {
  if (!isObject(file) || file.databaseMemory === undefined || file.database !== undefined)
    return [];
  return ['"databaseMemory" is there, and the project asks for no database.'];
}

/**
 * Where the containers do not fit each other, or the rest of the file. Apart from the
 * rules above, because zod asks this only once nothing else is wrong.
 */
function mistakesInContainers(file: unknown): string[] {
  if (!isObject(file)) return [];
  const { data: containers } = projectFileSchema.shape.containers.safeParse(file.containers);
  // Either there are none, or their own mistakes come first.
  if (containers === undefined) return [];
  const { database } = file;
  const secrets = isObject(file.secrets) ? file.secrets : {};
  const names = Object.keys(containers);
  const all = Object.entries(containers);
  const uses = all.filter(([, container]) => container.database).map(([name]) => name);
  const given = all.flatMap(([, container]) => container.secrets ?? []);
  return [
    names.length < 2 &&
      '"containers" is for two or more. A project with one program leaves it out.',
    !names.includes(WEB) &&
      `"containers" has to have one called "${WEB}": the address leads to it.`,
    ...names
      .filter((name) => TAKEN.includes(name))
      .map(
        (name) => `"${name}" in "containers" needs another name: the platform uses that itself.`,
      ),
    ...(['memory', 'cpus'] as const)
      .filter((field) => file[field] !== undefined)
      .map((field) => `"${field}" is at the top, and has to be in each container that needs it.`),
    database !== undefined &&
      uses.length === 0 &&
      '"database" is asked for, and no container has "database": true.',
    ...(database === undefined ? uses : []).map(
      (name) => `"${name}" in "containers" has a database, and the project asks for none.`,
    ),
    ...Object.keys(secrets)
      // What is no name is refused already, and can be a real value: that is not shown.
      .filter((secret) => SECRET_NAME.test(secret) && !given.includes(secret))
      .map((secret) => `"${secret}" is under "secrets", and no container names it.`),
    ...all.flatMap(([name, container]) =>
      (container.secrets ?? [])
        .filter((secret) => !Object.hasOwn(secrets, secret))
        .map(
          (secret) =>
            `"${name}" in "containers" names "${secret}", which is not under "secrets" at the top.`,
        ),
    ),
  ].filter((mistake) => mistake !== false);
}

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
  const mistakes = [
    ...(result.error?.issues ?? []).flatMap(describe),
    ...mistakesInDatabase(file),
    ...mistakesInContainers(file),
  ];
  if (result.success && mistakes.length === 0) return result.data;
  throw new CheckFailed(`${PROJECT_FILE} has to be corrected:\n  ${mistakes.join('\n  ')}`);
}

/** What is wrong with the value of one field, in the same words as above. */
export function mistakesIn(field: keyof ProjectFile, value: unknown): string[] {
  const result = projectFileSchema.safeParse({ [field]: value }, { reportInput: true });
  const issues = result.error?.issues ?? [];
  return issues.filter((issue) => issue.path[0] === field).flatMap(describe);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function describe(issue: z.core.$ZodIssue): string | string[] {
  const isInContainer = issue.path[0] === 'containers' && issue.path.length > 1;
  const [field, name] = isInContainer ? issue.path.slice(2) : issue.path;
  const where = isInContainer ? ` of "${String(issue.path[1])}" in "containers"` : '';
  if (issue.code === 'unrecognized_keys') {
    const { shape } = isInContainer ? containerSchema : projectFileSchema;
    const known = Object.keys(shape).join(', ');
    return issue.keys.map((key) => `"${key}"${where} is not a field. The fields are ${known}.`);
  }
  // The name of a container, or what is there in the place of its fields.
  if (isInContainer && field === undefined) {
    return `"${String(issue.path[1])}" in "containers" has a mistake. "containers" has to be ${CONTAINERS}.`;
  }
  if (field === undefined) return 'It has to be one object, between { and }.';
  // Without what is there: that can be a real secret, and this ends up in a public
  // log. Also when someone wrote it in the place of the name.
  if (field === 'secrets' && isInContainer) return `"secrets"${where} has to be ${OWN_SECRETS}.`;
  if (field === 'secrets') {
    const isName = typeof name === 'string' && /^[A-Z][A-Z0-9_]*$/.test(name);
    return `"secrets"${isName ? ` has a mistake at "${name}". It` : ''} has to be ${SECRETS}.`;
  }
  if (field === 'start' && issue.input !== undefined) {
    return `"start"${where} cannot be used. It has to be ${START}.`;
  }
  if (issue.input === undefined)
    return `"${String(field)}"${where} is missing. It has to be ${issue.message}.`;
  return `"${String(field)}"${where} is ${JSON.stringify(issue.input)}. It has to be ${issue.message}.`;
}
