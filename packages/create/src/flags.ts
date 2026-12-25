import { parseArgs } from 'node:util';
import { WrongUse } from '../../platform/src/lib/run.ts';
import { type Answers, mistakesInAnswer, usualAddress } from './answers.ts';

export const USAGE = `pnpm create @vyoh                 asks what it has to know
pnpm create @vyoh --name hello …  does not ask what is given

  --name         a-z, 0-9 and dashes; also the name of the folder
  --address      where it will be online; <name>.vyoh.gg when left out
  --description  one sentence about the project
  --audience     "users", or "me" for a personal tool
  --packages     a checkout of the platform repo, to copy its packages into the
                 project instead of installing them from npm`;

type Flags = { given: Partial<Answers>; packages: string | undefined; help: boolean };

/** Reads what is given on the command line, and fails with everything that is wrong in it. */
export function readFlags(args: string[]): Flags {
  const { packages, help = false, ...typed } = parse(args);
  if (help) return { given: {}, packages, help };
  const given = Object.fromEntries(
    Object.entries(typed).map(([question, value]) => [question, value.trim()]),
  );
  const mistakes = Object.entries(given).flatMap(([question, value]) =>
    mistakesInAnswer(question as keyof Answers, value),
  );
  if (mistakes.length > 0) throw new WrongUse(mistakes.join('\n'));
  return { given, packages, help };
}

function parse(args: string[]) {
  const text = { type: 'string' } as const;
  const options = {
    name: text,
    address: text,
    description: text,
    audience: text,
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

/** Whether there is nothing left to ask. An address alone is no reason to. */
export function isEnough(given: Partial<Answers>): given is Omit<Answers, 'address'> {
  return ['name', 'description', 'audience'].every((question) => question in given);
}

/** The answers when nobody is asked, which fails with everything that is missing. */
export function withoutAsking(given: Partial<Answers>): Answers {
  const { name, description, audience } = given;
  const missing = Object.entries({ name, description, audience })
    .filter(([, value]) => value === undefined)
    .flatMap(([question]) => mistakesInAnswer(question as keyof Answers, undefined));
  if (missing.length > 0) {
    throw new WrongUse(`${missing.join('\n')}\nGive each as a flag. --help lists them.`);
  }
  return { address: usualAddress(name ?? ''), ...given } as Answers;
}
