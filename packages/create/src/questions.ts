import { createInterface } from 'node:readline';
import { type Answers, isYes, mistakesInAnswer, usualAddress } from './answers.ts';
import { LOOKS } from './looks.ts';

/** Whoever was asked ended it, with Ctrl-C or Ctrl-D. */
export class Stopped extends Error {}

/**
 * Asks for each answer that is not given, and asks again until it is right. The
 * mail address is only asked when it is needed.
 */
export async function ask(
  given: Partial<Answers>,
  needed: (keyof Answers)[],
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): Promise<Answers> {
  const terminal = createInterface({ input, output });
  let ended = false;
  terminal.once('close', () => {
    ended = true;
  });
  // Keeps every line until it is asked for. `terminal.question` drops the rest
  // of a text that is pasted in one go.
  const lines = terminal[Symbol.asyncIterator]();

  const answerTo = async (question: keyof Answers, text: string, usual = ''): Promise<string> => {
    const known = given[question];
    if (typeof known === 'string') return known;
    for (;;) {
      terminal.setPrompt(usual ? `${text} (${usual}) ` : `${text} `);
      if (!ended) terminal.prompt();
      const line = await lines.next();
      if (line.done) throw new Stopped();
      const answer = line.value.trim() || usual;
      const mistakes = mistakesInAnswer(question, answer);
      if (mistakes.length === 0) return answer;
      output.write(`${mistakes.join('\n')}\n`);
    }
  };

  try {
    const name = await answerTo('name', 'What is it called?');
    const address = await answerTo('address', 'Where will it be online?', usualAddress(name));
    const description = await answerTo('description', 'What is it, in one sentence?');
    const audience = await answerTo('audience', 'Who is it for, "users" or "me"?');
    const database =
      given.database ?? isYes(await answerTo('database', 'Does it need a database?', 'no'));
    if (given.look === undefined) output.write(`${listOfLooks()}\n`);
    const look = await answerTo('look', 'Which look does it start with?', 'neutral');
    const answers = { ...given, name, address, description, audience, database, look } as Answers;
    if (needed.includes('email')) {
      const why = 'git has no mail address for a new project.';
      answers.email = await answerTo('email', `${why} Which one goes in its commits?`);
    }
    return answers;
  } finally {
    terminal.close();
  }
}

const listOfLooks = () =>
  Object.entries(LOOKS)
    .map(([look, what]) => `  ${look.padEnd(10)}${what}`)
    .join('\n');
