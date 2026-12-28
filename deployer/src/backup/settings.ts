import { type Backblaze, backblaze, type Place, type Server, server } from './places.ts';

export type Settings = {
  /** Who can open the copies that are sent away: the public key, for `age`. */
  recipient: string;
  places: Place[];
  /** The address of a check at healthchecks.io, for as long as there is one. */
  reportTo?: string | undefined;
};

const MISTAKE = 'The settings of the backups are wrong';

/** Never says what is in the settings, because the log is no place for a key. */
export function parseSettings(text: string): Settings {
  let settings: { recipient?: string; places?: (Backblaze | Server)[]; reportTo?: string } | null;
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
  const isAddress = typeof reportTo === 'string' && URL.canParse(reportTo);
  if (reportTo !== undefined && !isAddress) {
    throw new Error(`${MISTAKE}: "reportTo" is not an address.`);
  }
  return { recipient, places: places.map(placeOf), reportTo };
}

/** What the settings of a place need, and how each part looks. */
const PARTS = {
  backblaze: { bucket: /./, keyId: /./, key: /./ },
  // They become arguments of ssh.
  server: {
    name: /^[\w.-]+$/,
    address: /^ssh:\/\/[\w.-]+@[\w.-]+(:\d+)?$/,
    hostKey: /^ssh-ed25519 [A-Za-z0-9+/]+=*$/,
    identity: /^\/[\w./-]+$/,
  },
};

function placeOf(place: Backblaze | Server, index: number): Place {
  const which = `${MISTAKE}: place ${index + 1}`;
  if (place?.kind !== 'backblaze' && place?.kind !== 'server') {
    throw new Error(`${which} is of an unknown kind.`);
  }
  for (const [part, form] of Object.entries(PARTS[place.kind])) {
    const value = (place as Record<string, unknown>)[part];
    if (typeof value !== 'string' || !form.test(value)) {
      throw new Error(`${which} has no "${part}", or a wrong one.`);
    }
  }
  return place.kind === 'server' ? server(place) : backblaze(place);
}
