// Which servers there are, and what the entry of a project on the list says about its
// own. The deployer reads it to take only its own projects, and the commands to find
// the server of one.
//
// The deployer has no packages in its image. So this file imports none.

/** What ssh on the laptop calls them, and `SERVER` in the settings of each deployer. */
export const SERVERS = ['vyoh', 'vyoh-argus'];
/** Of a project whose entry names none. */
export const USUAL_SERVER = 'vyoh';

/** The container that the address of a project leads to, when it has several. */
export const WEB = 'web';

/** The parts of an entry that this file is about. */
export type Placed = {
  server?: string | undefined;
  /** On the loopback address of its server, for a project with one container. */
  port?: number | undefined;
  /** For one with several: a port for each, by its name. */
  ports?: Record<string, number> | undefined;
};

export const serverOf = ({ server = USUAL_SERVER }: Placed): string => server;

/** Every port that an entry takes. */
export const portsOf = ({ port, ports }: Placed): number[] => [
  ...(port === undefined ? [] : [port]),
  ...Object.values(ports ?? {}),
];
