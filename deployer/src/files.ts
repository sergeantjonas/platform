import { open, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import type { Version } from './deploy.ts';

/** All the deployer remembers about a project. Everything else it asks Docker. */
export type Facts = {
  /** The last version that passed its watch. */
  lastGood: Version | null;
  /** Deploy numbers that are not tried again. */
  failed: number[];
};

const FACTS = 'facts.json';

export async function readFacts(directory: string): Promise<Facts> {
  try {
    return JSON.parse(await readFile(join(directory, FACTS), 'utf8'));
  } catch (error) {
    // Only a missing file means a new project. One that cannot be read must not
    // pass for that: the running version would count as having no way back.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { lastGood: null, failed: [] };
    throw error;
  }
}

export function writeFacts(directory: string, facts: Facts): Promise<void> {
  return replaceFile(join(directory, FACTS), `${JSON.stringify(facts, null, 2)}\n`);
}

/** Leaves the old or the new content, also when the power goes in between. */
export async function replaceFile(path: string, content: string): Promise<void> {
  const temporary = `${path}.new`;
  const file = await open(temporary, 'w');
  try {
    await file.writeFile(content);
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temporary, path);
}
