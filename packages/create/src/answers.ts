import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { mistakesIn, type ProjectFile } from '../../platform/src/lib/project-file.ts';

export type Answers = Pick<ProjectFile, 'name' | 'address' | 'audience'> & {
  /** One sentence about the project. */
  description: string;
};

/**
 * What is wrong with an answer, or with one that is missing. For all but the
 * sentence, these are the rules and the words of `platform verify`.
 */
export function mistakesInAnswer(question: keyof Answers, value: string | undefined): string[] {
  if (question === 'description') return mistakesInSentence(value);
  const mistakes = mistakesIn(question, value);
  if (question === 'name' && value !== undefined && mistakes.length === 0) {
    const folder = resolve(value);
    if (existsSync(folder)) return [`${folder} is already there.`];
  }
  return mistakes;
}

function mistakesInSentence(value: string | undefined): string[] {
  const rule = 'It has to be one sentence, on one line.';
  if (value === undefined) return [`"description" is missing. ${rule}`];
  if (/^\s*$|\n/.test(value)) return [`"description" is ${JSON.stringify(value)}. ${rule}`];
  return [];
}

export const usualAddress = (name: string) => `${name}.vyoh.gg`;
