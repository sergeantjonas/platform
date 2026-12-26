import { join } from 'node:path';
import { migrate } from '@vyoh/server/database';

await migrate(join(import.meta.dirname, 'db/migrations'));
