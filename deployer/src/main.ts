// The deployer. Runs until it is stopped, which it can be at any point.

import { SERVERS } from '../../packages/platform/src/lib/servers.ts';
import { run } from './run.ts';
import { parseAlso } from './sign-in/gates.ts';

const {
  SERVER = '',
  LIST_REPO,
  STATE_DIRECTORY = '/state',
  BACKUPS_DIRECTORY = '/backups',
  SECRETS_KEY = '/run/secrets/secrets-key',
  REPOS = 'https://github.com',
  REGISTRY = 'ghcr.io',
  INTERVAL_SECONDS = '60',
  PULSE = '',
  PULSE_KEY = '/run/secrets/pulse-key',
  WAYS_OUT = '',
  KEYCLOAK = '',
  KEYCLOAK_KEYS = '/run/secrets/keycloak-keys',
  ALSO_BEHIND_GATE = '',
} = process.env;
const intervalMs = Number(INTERVAL_SECONDS) * 1000;
// Without a usual one: a deployer that forgot which server it is on would start the
// projects of another one.
if (!SERVERS.includes(SERVER)) {
  throw new Error(`SERVER is "${SERVER}". Set it to ${SERVERS.join(' or ')}.`);
}
if (!LIST_REPO) throw new Error('Set LIST_REPO to the repo with the list of projects.');
if (!(intervalMs > 0)) throw new Error(`INTERVAL_SECONDS is "${INTERVAL_SECONDS}".`);

await run({
  server: SERVER,
  stateDirectory: STATE_DIRECTORY,
  backupsDirectory: BACKUPS_DIRECTORY,
  listRepo: LIST_REPO,
  secretsKey: SECRETS_KEY,
  repos: REPOS,
  registry: REGISTRY,
  intervalMs,
  pulse: PULSE ? { address: PULSE, key: PULSE_KEY } : undefined,
  waysOut: WAYS_OUT ? { file: WAYS_OUT } : undefined,
  keycloak: KEYCLOAK
    ? { address: KEYCLOAK, keys: KEYCLOAK_KEYS, also: parseAlso(ALSO_BEHIND_GATE) }
    : undefined,
  log: console.log,
});
