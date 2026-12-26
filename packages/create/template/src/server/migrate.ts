import { join } from 'node:path';
import { migrate } from '@vyoh/server/database';

// The deployer starts this file from the image, before the new version. Its
// place is fixed.
await migrate(join(import.meta.dirname, 'db/migrations'));
