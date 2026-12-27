// The deployer. Runs until it is stopped, which it can be at any point.

import { run } from './run.ts';

const {
  LIST_REPO,
  STATE_DIRECTORY = '/state',
  BACKUPS_DIRECTORY = '/backups',
  SECRETS_KEY = '/run/secrets/secrets-key',
  REPOS = 'https://github.com',
  REGISTRY = 'ghcr.io',
  INTERVAL_SECONDS = '60',
} = process.env;
const intervalMs = Number(INTERVAL_SECONDS) * 1000;
if (!LIST_REPO) throw new Error('Set LIST_REPO to the repo with the list of projects.');
if (!(intervalMs > 0)) throw new Error(`INTERVAL_SECONDS is "${INTERVAL_SECONDS}".`);

await run({
  stateDirectory: STATE_DIRECTORY,
  backupsDirectory: BACKUPS_DIRECTORY,
  listRepo: LIST_REPO,
  secretsKey: SECRETS_KEY,
  repos: REPOS,
  registry: REGISTRY,
  intervalMs,
  log: console.log,
});
