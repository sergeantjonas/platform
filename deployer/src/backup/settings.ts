import { type Backblaze, backblaze, type Place } from './places.ts';

export type Settings = {
  /** Who can open the copies that are sent away: the public key, for `age`. */
  recipient: string;
  places: Place[];
  /** The address of the check at healthchecks.io. */
  reportTo: string;
};

const MISTAKE = 'The settings of the backups are wrong';

/** Never says what is in the settings, because the log is no place for a key. */
export function parseSettings(text: string): Settings {
  let settings: { recipient?: string; places?: Backblaze[]; reportTo?: string } | null;
  try {
    settings = JSON.parse(text);
  } catch {
    throw new Error(`${MISTAKE}: they are not JSON.`);
  }
  const { recipient, places, reportTo } = settings ?? {};
  // Someone can also paste the private key here.
  if (typeof recipient !== 'string' || !/^age1[0-9a-z]+$/.test(recipient)) {
    throw new Error(`${MISTAKE}: "recipient" is not a public key of age.`);
  }
  if (!Array.isArray(places) || places.length === 0) {
    throw new Error(`${MISTAKE}: "places" names no place for the copies.`);
  }
  if (typeof reportTo !== 'string' || !URL.canParse(reportTo)) {
    throw new Error(`${MISTAKE}: "reportTo" is not an address.`);
  }
  return { recipient, places: places.map(placeOf), reportTo };
}

function placeOf(place: Backblaze, index: number): Place {
  const which = `${MISTAKE}: place ${index + 1}`;
  if (place?.kind !== 'backblaze') throw new Error(`${which} is of an unknown kind.`);
  for (const part of ['bucket', 'keyId', 'key'] as const) {
    if (typeof place[part] !== 'string' || place[part] === '') {
      throw new Error(`${which} has no "${part}".`);
    }
  }
  return backblaze(place);
}
