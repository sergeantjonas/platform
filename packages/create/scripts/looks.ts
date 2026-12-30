// Copies the looks that a project can start with from @vyoh/ui, each with its brief. The
// build runs this, because someone who makes a project does not have that package yet.

import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LOOKS } from '../src/looks.ts';

const FROM = join(import.meta.dirname, '../../ui/looks');
const TO = join(import.meta.dirname, '../looks');

rmSync(TO, { recursive: true, force: true });
mkdirSync(TO);
for (const look of Object.keys(LOOKS)) {
  // The template has this one itself, with a brief that is still empty.
  if (look === 'neutral') continue;
  for (const file of [`${look}.css`, `${look}.md`]) copyFileSync(join(FROM, file), join(TO, file));
}
