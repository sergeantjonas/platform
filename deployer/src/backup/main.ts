// The nightly backups. Runs until it is stopped, which it can be at any point.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SERVERS } from '../../../packages/platform/src/lib/servers.ts';
import { findDatabases } from './databases.ts';
import { everyNight } from './every-night.ts';
import { night } from './night.ts';
import { reportTo } from './report.ts';
import { parseSettings } from './settings.ts';
import { toPulse } from './to-pulse.ts';

const {
  BACKUPS_DIRECTORY = '/backups',
  SETTINGS_FILE = '/settings/backups.json',
  BACKUP_AT = '02:30',
  SERVER = '',
  PULSE = '',
  PULSE_KEY = '/run/secrets/pulse-backups-key',
} = process.env;
if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(BACKUP_AT)) {
  throw new Error(`BACKUP_AT is "${BACKUP_AT}", and not a time such as 02:30.`);
}
// Pulse would refuse the report of another one, and only after the first night.
if (PULSE && !SERVERS.includes(SERVER)) {
  throw new Error(`SERVER is "${SERVER}". Set it to ${SERVERS.join(' or ')}.`);
}
const {
  recipient,
  places,
  reportTo: address,
} = parseSettings(await readFile(SETTINGS_FILE, 'utf8'));
const RETRY_AFTER_MS = 15_000;
const log = console.log;

if (!PULSE && address === undefined) log('nobody hears how a night went: set PULSE');

await everyNight({
  at: BACKUP_AT,
  notePath: join(BACKUPS_DIRECTORY, 'last-night.json'),
  doNight: async (startedAt) =>
    night(await findDatabases(), {
      startedAt,
      backupsDirectory: BACKUPS_DIRECTORY,
      recipient,
      places,
      minimumFree: 20e9,
      retryAfterMs: RETRY_AFTER_MS,
      comesBackMs: 30_000,
      log,
    }),
  report: async (result) => {
    if (address !== undefined) await reportTo(address, result, RETRY_AFTER_MS, log);
  },
  pulse: PULSE ? toPulse({ address: PULSE, key: PULSE_KEY, server: SERVER, log }) : undefined,
  log,
});
