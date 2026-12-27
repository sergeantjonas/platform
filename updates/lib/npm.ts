import { CheckFailed } from '../../packages/platform/src/lib/run.ts';

const REGISTRY = 'https://registry.npmjs.org';

/** Reads JSON from an address. `undefined` when nothing is there. */
export type Ask = (address: string) => Promise<unknown>;

export type Published = {
  version: string;
  dist: { integrity: string };
  engines?: { node?: string };
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  cpu?: string[];
  os?: string[];
  libc?: string[];
};

export type Npm = ReturnType<typeof npmWith>;

export function npmWith(ask: Ask) {
  const place = (name: string) => `${REGISTRY}/${name.replace('/', '%2f')}`;
  return {
    /** What was published as one version. */
    async manifest(name: string, version: string): Promise<Published> {
      const found = (await ask(`${place(name)}/${version}`)) as Published | undefined;
      if (found?.version !== version) throw new CheckFailed(`npm has no ${name} ${version}.`);
      return found;
    },
    /** When a version came out. */
    async published(name: string, version: string): Promise<Date> {
      const found = (await ask(place(name))) as
        | { time?: Record<string, string>; versions?: Record<string, unknown> }
        | undefined;
      const time = new Date(found?.time?.[version] ?? '');
      // npm keeps the time of a version that was withdrawn.
      if (found?.versions?.[version] === undefined || Number.isNaN(time.getTime())) {
        throw new CheckFailed(`npm has no ${name} ${version}.`);
      }
      return time;
    },
  };
}
