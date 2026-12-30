import { parseArgs } from 'node:util';
import { WrongUse } from '../../platform/src/lib/run.ts';
import { type Answers, mistakesInAnswer, usualAddress } from './answers.ts';
import { LOOKS } from './looks.ts';

const OTHERS = Object.keys(LOOKS)
  .filter((look) => look !== 'neutral')
  .join(', ');

export const USAGE = `pnpm create @vyoh                 asks what it has to know
pnpm create @vyoh --name hello …  does not ask what is given

  --name         a-z, 0-9 and dashes; also the name of the folder
  --address      where it will be online; <name>.vyoh.gg when left out
  --description  one sentence about the project
  --audience     "users", or "me" for a personal tool
  --database     gives it a Postgres database; without this it has none
  --look         the look it starts with; neutral when left out. The others are
                 ${OTHERS}
  --email        the mail address for its commits, needed when git has none
  --packages     a checkout of the platform repo, to copy its packages into the
                 project instead of installing them from npm`;

type Flags = { given: Partial<Answers>; packages: string | undefined; help: boolean };

/** Reads what is given on the command line, and fails with everything that is wrong in it. */
export function readFlags(args: string[]): Flags {
  const { packages, help = false, database, ...typed } = parse(args);
  if (help) return { given: {}, packages, help };
  const texts = Object.fromEntries(
    Object.entries(typed).map(([question, value]) => [question, value.trim()]),
  );
  const mistakes = Object.entries(texts).flatMap(([question, value]) =>
    mistakesInAnswer(question as keyof Answers, value),
  );
  if (mistakes.length > 0) throw new WrongUse(mistakes.join('\n'));
  const given = database === undefined ? texts : { ...texts, database };
  return { given, packages, help };
}

function parse(args: string[]) {
  const text = { type: 'string' } as const;
  const options = {
    name: text,
    address: text,
    description: text,
    audience: text,
    database: { type: 'boolean' },
    look: text,
    email: text,
    packages: text,
    help: { type: 'boolean', short: 'h' },
  } as const;
  try {
    return parseArgs({ args, options }).values;
  } catch (error) {
    // A flag that does not exist, or one without its value.
    throw new WrongUse(`${(error as Error).message}\n\n${USAGE}`);
  }
}

/**
 * What a project cannot do without. An address has a usual one, a database is left out,
 * and the look is neutral.
 */
export function neededAnswers(gitHasEmail: boolean): (keyof Answers)[] {
  return ['name', 'description', 'audience', ...(gitHasEmail ? [] : ['email' as const])];
}

/** Whether there is nothing left to ask. */
export function isEnough(given: Partial<Answers>, needed: (keyof Answers)[]): boolean {
  return needed.every((question) => question in given);
}

/** The answers when nobody is asked, which fails with everything that is missing. */
export function withoutAsking(given: Partial<Answers>, needed: (keyof Answers)[]): Answers {
  const missing = needed
    .filter((question) => given[question] === undefined)
    .flatMap((question) => mistakesInAnswer(question, undefined));
  if (missing.length > 0) {
    throw new WrongUse(`${missing.join('\n')}\nGive each as a flag. --help lists them.`);
  }
  const usual = { address: usualAddress(given.name ?? ''), database: false, look: 'neutral' };
  return { ...usual, ...given } as Answers;
}
