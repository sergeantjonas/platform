import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { mistakesIn, type ProjectFile } from '../../platform/src/lib/project-file.ts';
import { LOOKS, type Look } from './looks.ts';

export type Answers = Pick<ProjectFile, 'name' | 'address' | 'audience'> & {
  /** One sentence about the project. */
  description: string;
  database: boolean;
  /** The look that it starts with. */
  look: Look;
  /** For the commits of this project. Left out when git finds one by itself. */
  email?: string;
};

/**
 * What is wrong with an answer, or with one that is missing. For what
 * is in the project file, these are the rules and the words of `platform verify`.
 */
export function mistakesInAnswer(question: keyof Answers, value: string | undefined): string[] {
  if (question === 'description') return mistakesInSentence(value);
  if (question === 'email') return mistakesInEmail(value);
  if (question === 'look') return mistakesInLook(value);
  if (question === 'database') {
    return isYesOrNo(value) ? [] : [`"${value}" is no answer to that. It has to be "yes" or "no".`];
  }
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

function mistakesInEmail(value: string | undefined): string[] {
  if (value === undefined) {
    return ['"email" is missing. git has no mail address for the first commit of a new project.'];
  }
  if (/^\w[^\s@<>]*@[^\s@<>]+$/.test(value)) return [];
  return [
    `"email" is ${JSON.stringify(value)}. It has to be a mail address, as in you@example.com.`,
  ];
}

function mistakesInLook(value = ''): string[] {
  if (Object.hasOwn(LOOKS, value)) return [];
  const names = Object.keys(LOOKS).map((look) => `"${look}"`);
  return [`"look" is ${JSON.stringify(value)}. It has to be one of ${names.join(', ')}.`];
}

const isYesOrNo = (value = '') => /^(y|yes|n|no)$/i.test(value);
export const isYes = (value: string) => /^y/i.test(value);

export const usualAddress = (name: string) => `${name}.vyoh.gg`;
