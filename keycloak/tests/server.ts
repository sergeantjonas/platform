import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { docker, dockerOutput } from '../../deployer/src/docker.ts';
import {
  databaseService,
  databaseUrl,
  MAKE_DATA,
  makerArguments,
  setUp,
} from '../../packages/platform/src/lib/database.ts';

// Everything a test makes starts with this, so what a test that was cut off left
// behind can be found and removed.
const PREFIX = 'keycloak-test-';
/** As on the server, where `infra` runs it. */
const LIMITS = [
  ...['--memory', '768m', '--memory-swap', '768m', '--cpus', '2', '--pids-limit', '512'],
  ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
  ...['--read-only', '--tmpfs', '/tmp', '--tmpfs', '/opt/keycloak/data:uid=1000,gid=0'],
];
/** What the browser sees. Nothing answers there: a test asks the container itself. */
export const ADDRESS = 'https://id.vyoh.gg';
export const ADMIN_ADDRESS = 'http://localhost:2200';

type Options = {
  /** Where the browser reaches it. */
  address?: string;
  /** On this computer. Any that is free, when it is left out. */
  port?: number;
  /** Folders with themes, beside the one of the image. */
  themes?: Record<string, string>;
  variables?: Record<string, string>;
};

/**
 * A Postgres and a Keycloak on a network of their own, with the variables, the
 * limits and the kinds of secrets that the server gives them.
 */
export class Server {
  readonly #network: string;
  readonly #database: string;
  readonly #keycloak: string;
  readonly #settings: string;
  #ports = { public: 0, health: 0 };
  #log = '';
  /** Made for this run, and in no file. */
  readonly secrets = { database: secret(), settings: secret(), deployer: secret() };
  readonly #options: Required<Omit<Options, 'port'>> & Pick<Options, 'port'>;

  constructor(name: string, options: Options = {}) {
    this.#options = { address: ADDRESS, themes: {}, variables: {}, ...options };
    this.#network = `${PREFIX}${name}`;
    this.#database = `${this.#network}-database`;
    this.#keycloak = `${this.#network}-keycloak`;
    this.#settings = `${this.#network}-settings`;
  }

  /** Makes an empty database. */
  async makeDatabase(): Promise<void> {
    await this.remove();
    await docker(['network', 'create', this.#network]);
    const { image, entrypoint, command } = databaseService(this.#database);
    const maker = makerArguments(this.#database);
    await docker(['run', '--rm', ...maker, '--env', 'MAKE=yes', image, '-c', MAKE_DATA]);
    await docker([
      ...['run', '--detach', '--name', this.#database],
      ...['--network', this.#network, '--network-alias', 'database'],
      ...['--user', 'postgres', '--memory', '256m', '--memory-swap', '256m', '--cpus', '1'],
      ...['--volume', `${this.#database}:/var/lib/postgresql`],
      ...['--entrypoint', entrypoint[0] ?? '', image, ...entrypoint.slice(1), ...command],
    ]);
    const psql = ['exec', '--interactive', this.#database, 'psql', '--username', 'postgres'];
    await until(() => docker(psql, undefined, setUp(this.secrets.database)));
  }

  /** Starts this image on the database, in the place of the one that runs. Returns the seconds. */
  async start(image: string): Promise<number> {
    await this.#keepLog();
    await docker(['rm', '--force', this.#keycloak]);
    const { host, pathname } = new URL(databaseUrl('', 'database'));
    const variables = {
      KC_DB_URL: `jdbc:postgresql://${host}${pathname}`,
      KC_DB_USERNAME: 'app',
      KC_DB_PASSWORD: this.secrets.database,
      KC_HOSTNAME: this.#options.address,
      KC_HOSTNAME_ADMIN: ADMIN_ADDRESS,
      KC_BOOTSTRAP_ADMIN_CLIENT_SECRET: this.secrets.settings,
      ...this.#options.variables,
    };
    const from = performance.now();
    await docker([
      ...['run', '--detach', '--name', this.#keycloak, ...LIMITS],
      ...['--network', this.#network, '--network-alias', 'keycloak'],
      ...['--publish', `127.0.0.1:${this.#options.port ?? ''}:8080`],
      ...['--publish', '127.0.0.1::9000'],
      ...Object.entries(this.#options.themes).flatMap(([name, folder]) => [
        ...['--volume', `${folder}:/opt/keycloak/themes/${name}:ro`],
      ]),
      ...environment(variables),
      image,
    ]);
    return this.#untilItAnswers(from);
  }

  /** Kills it, as Docker does when the memory runs out. Returns the seconds until it is back. */
  async killAndStart(): Promise<number> {
    await this.kill();
    return this.startAgain();
  }

  async kill(): Promise<void> {
    await docker(['kill', this.#keycloak]);
  }

  /** Takes requests meanwhile, and answers none. */
  async hang(meanwhile: () => Promise<void>): Promise<void> {
    await docker(['pause', this.#keycloak]);
    try {
      await meanwhile();
    } finally {
      await docker(['unpause', this.#keycloak]);
    }
  }

  /** With all that it had. Returns the seconds until it is back. */
  async startAgain(): Promise<number> {
    const from = performance.now();
    await docker(['start', this.#keycloak]);
    return this.#untilItAnswers(from);
  }

  async #untilItAnswers(from: number): Promise<number> {
    const port = async (inside: number) =>
      Number((await docker(['port', this.#keycloak, `${inside}`])).split(':').at(-1));
    this.#ports = { public: await port(8080), health: await port(9000) };
    await until(async () => {
      if ((await docker(['inspect', '--format', '{{.State.Running}}', this.#keycloak])) !== 'true')
        throw new Stopped(`Keycloak stopped:\n${await this.#logOf(this.#keycloak)}`);
      const ready = await fetch(`http://127.0.0.1:${this.#ports.health}/health/ready`);
      if (!ready.ok) throw new Error(`Its health is ${ready.status}.`);
    });
    return (performance.now() - from) / 1_000;
  }

  /** Runs `bring-in` once, and fails when that does. */
  async bringInSettings(image: string, secrets: Partial<Server['secrets']> = {}): Promise<void> {
    const { settings, deployer } = { ...this.secrets, ...secrets };
    try {
      await docker([
        ...['run', '--name', this.#settings, '--network', this.#network],
        ...['--memory', '256m', '--memory-swap', '256m', '--read-only', '--tmpfs', '/tmp'],
        ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
        ...environment({
          KEYCLOAK_URL: 'http://keycloak:8080',
          KEYCLOAK_CLIENTSECRET: settings,
          DEPLOYER_SECRET: deployer,
        }),
        ...['--entrypoint', '/opt/settings/bring-in', image],
      ]);
    } finally {
      this.#log += await this.#logOf(this.#settings);
      await docker(['rm', '--force', this.#settings]);
    }
  }

  /** Where nginx would find it. */
  get port(): number {
    return this.#ports.public;
  }

  /** The way nginx passes a request on. A redirect is not followed. */
  request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('X-Forwarded-Proto', 'https');
    headers.set('X-Forwarded-Host', new URL(ADDRESS).host);
    const url = `http://127.0.0.1:${this.#ports.public}${path}`;
    return fetch(url, { ...init, headers, redirect: 'manual' });
  }

  /**
   * The memory of its own that it uses now, in MB. Docker's figure also counts the
   * files that the kernel remembers for it, up to 200 MB, which go when there is no
   * room for them.
   */
  async memory(): Promise<number> {
    const file = '/sys/fs/cgroup/memory.stat';
    const stat = await docker(['exec', this.#keycloak, 'bash', '-c', `echo "$(<${file})"`]);
    return Math.round(Number(/^anon (\d+)$/m.exec(stat)?.[1]) / 1024 / 1024);
  }

  /** All that Keycloak and the settings tool have written, from every start. */
  async log(): Promise<string> {
    await this.#keepLog();
    return this.#log;
  }

  async #keepLog(): Promise<void> {
    this.#log += await this.#logOf(this.#keycloak);
  }

  async #logOf(container: string): Promise<string> {
    const { stdout, stderr } = await dockerOutput(['logs', container]).catch(() => ({
      stdout: '',
      stderr: '',
    }));
    return `${stdout}${stderr}`;
  }

  async remove(): Promise<void> {
    await docker(['rm', '--force', this.#keycloak, this.#settings, this.#database]);
    await docker(['volume', 'rm', '--force', this.#database]);
    await docker(['network', 'rm', '--force', this.#network]);
  }
}

class Stopped extends Error {}

const secret = () => randomBytes(24).toString('hex');

const environment = (variables: Record<string, string>) =>
  Object.entries(variables).flatMap(([name, value]) => ['--env', `${name}=${value}`]);

/** Tries again until it works, and fails with its last error when that takes too long. */
async function until(works: () => Promise<unknown>, seconds = 90): Promise<void> {
  const deadline = performance.now() + seconds * 1_000;
  for (;;) {
    try {
      await works();
      return;
    } catch (error) {
      if (error instanceof Stopped || performance.now() > deadline) throw error;
      await wait(100);
    }
  }
}
