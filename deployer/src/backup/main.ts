// The nightly backups. Runs until it is stopped, which it can be at any point.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findDatabases } from './databases.ts';
import { everyNight } from './every-night.ts';
import { night } from './night.ts';
import { reportTo } from './report.ts';
import { parseSettings } from './settings.ts';

const {
  BACKUPS_DIRECTORY = '/backups',
  SETTINGS_FILE = '/settings/backups.json',
  BACKUP_AT = '02:30',
} = process.env;
if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(BACKUP_AT)) {
  throw new Error(`BACKUP_AT is "${BACKUP_AT}", and not a time such as 02:30.`);
}
const {
  recipient,
  places,
  reportTo: address,
} = parseSettings(await readFile(SETTINGS_FILE, 'utf8'));
const RETRY_AFTER_MS = 15_000;
const log = console.log;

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
  report: (result) => reportTo(address, result, RETRY_AFTER_MS, log),
  log,
});
