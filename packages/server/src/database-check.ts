import type { FastifyInstance } from 'fastify';

/** Finds out whether the project's database answers. Never throws, and never waits long. */
export type DatabaseCheck = () => Promise<boolean>;

// Between `openDatabase` and `/health`, which are in two entries of this
// package: only the first may load the driver, because a project without a
// database does not have it.
const PLACE = Symbol('the check of the database');
type WithPlace = { [PLACE]: { check?: DatabaseCheck; taken: boolean } };

export function makePlaceForCheck(app: FastifyInstance): void {
  app.decorate(PLACE, { taken: false });
}

/** For `openDatabase`. */
export function setDatabaseCheck(app: FastifyInstance, check: DatabaseCheck): void {
  const place = (app as unknown as WithPlace)[PLACE];
  if (place.check) throw new Error('This app has opened its database already.');
  // `/health` would answer 200 whatever happens to the database.
  if (place.taken) throw new Error('Call openDatabase right after createServer, not in a plugin.');
  place.check = check;
}

/** For `/health`. Without a database there is no check. */
export function takeDatabaseCheck(app: FastifyInstance): DatabaseCheck | undefined {
  const place = (app as unknown as WithPlace)[PLACE];
  place.taken = true;
  return place.check;
}
