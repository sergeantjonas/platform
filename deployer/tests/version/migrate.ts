// Stands in for a project's migrations. It leaves a line in the table `migrated`
// for every deploy number that it ran for, so that a test can see that it did.

import { execFileSync } from 'node:child_process';

const { FAULT, DATABASE_URL = '', DEPLOY_NUMBER } = process.env;

function query(sql: string): string {
  const options = ['--no-psqlrc', '--quiet', '--tuples-only', '--no-align'];
  const stop = ['--set', 'ON_ERROR_STOP=1', '--single-transaction'];
  const args = [DATABASE_URL, ...options, ...stop, '--command', sql];
  return execFileSync('psql', args, { encoding: 'utf8' }).trim();
}

if (FAULT === 'fails to migrate') {
  console.error('there is no such column');
  process.exit(3);
}
// The table `busy` stands in for one that somebody uses.
if (FAULT === 'finds a table in use' && query("select to_regclass('busy')") !== '') {
  process.exit(75);
}
query('create table if not exists migrated (by int unique)');
const isNew = query(
  `insert into migrated values (${DEPLOY_NUMBER}) on conflict do nothing returning by`,
);
// Only after the change, so a test can stop the deployer between the two. The
// next time there is nothing left to do.
if (FAULT === 'never ends its migration' && isNew !== '') setInterval(() => {}, 1_000);
