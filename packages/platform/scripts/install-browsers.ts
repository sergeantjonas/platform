// Installs browsers for the tests of this repo, as `platform verify` does it for a project:
//
//   node install-browsers.ts chromium webkit

import { installBrowsers } from '../src/lib/browsers.ts';
import { CheckFailed } from '../src/lib/run.ts';

try {
  installBrowsers(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
}
