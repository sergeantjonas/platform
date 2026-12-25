// Writes the rules of the project file for the editor. A part of the build.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as z from 'zod';
import { projectFileSchema } from '../src/lib/project-file.ts';

// The version of JSON Schema that editors know best.
const schema = {
  ...z.toJSONSchema(projectFileSchema, { target: 'draft-7' }),
  // For VS Code, because the command takes them too.
  allowTrailingCommas: true,
};
const path = join(import.meta.dirname, '../project.schema.json');
writeFileSync(path, `${JSON.stringify(schema, null, 2)}\n`);
