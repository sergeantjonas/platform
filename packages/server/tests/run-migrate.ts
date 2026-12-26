// What a project has in `src/server/migrate.ts`, with the folder as an argument.
import { migrate } from '@vyoh/server/database';

await migrate(process.argv[2] ?? '');
console.log('and after it');
