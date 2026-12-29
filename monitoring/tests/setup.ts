import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { readImage } from '../../images/lib/image.ts';
import { docker, SYSTEM_LOG } from './stores.ts';

declare module 'vitest' {
  interface ProvidedContext {
    project: string;
  }
}

/**
 * Starts all of it once, with the images of this commit and the one that `infra` runs as it is.
 * Of two of them a few settings are changed: see `measureOften` and `standInForPulse`.
 */
export default async function setup(vitest: TestProject) {
  const folder = mkdtempSync(join(tmpdir(), 'monitoring-test-'));
  const project = `monitoring-test-${process.pid}`;
  writeFileSync(join(folder, 'key'), 'trial');
  makeSystemLog(folder);
  standInForPulse(folder);
  measureOften(folder);
  const named = readFileSync(join(import.meta.dirname, '../images/Dockerfile'), 'utf8');
  const asIs = (name: string) => {
    const [, image] = new RegExp(`^FROM (\\S+) AS ${name}$`, 'm').exec(named) ?? [];
    if (!image) throw new Error(`images/Dockerfile has no line "FROM ... AS ${name}"`);
    return image;
  };
  const settings = {
    LOGS: asIs('logs'),
    FILTER: readImage('filter').tag,
    COLLECTOR: readImage('collector').tag,
    NUMBERS: readImage('numbers').tag,
    GRAFANA: readImage('grafana').tag,
    WAY_IN_PORT: `${await freePort()}`,
    COLLECTOR_PORT: `${await freePort()}`,
    FOLDER: folder,
  };
  const env = join(folder, 'env');
  writeFileSync(
    env,
    Object.entries(settings)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(''),
  );
  const compose = ['compose', '--env-file', env, '--project-name', project];
  const file = ['--file', join(import.meta.dirname, 'compose.yaml')];
  const down = () => {
    docker(...compose, ...file, 'down', '--volumes', '--timeout', '1');
    rmSync(folder, { recursive: true, force: true });
  };
  try {
    docker(...compose, ...file, 'up', '--detach', '--quiet-pull');
  } catch (error) {
    down();
    throw error;
  }
  vitest.provide('project', project);
  return down;
}

/** The settings in an image, with some of them changed. It stops when one is not there. */
function changed(image: string, file: string, changes: [real: string, here: string][]): string {
  let settings = docker('run', '--rm', '--entrypoint', 'cat', readImage(image).tag, file);
  for (const [real, here] of changes) {
    if (!settings.includes(real)) throw new Error(`${file} has no "${real}"`);
    settings = settings.replaceAll(real, here);
  }
  return settings;
}

/**
 * The collector measures the server once a minute, and a test restarts it. The next number
 * can then come later than another test waits.
 */
function measureOften(folder: string) {
  const settings = changed('collector', '/etc/alloy/config.alloy', [
    ['scrape_interval = "1m"', 'scrape_interval = "5s"\n\tscrape_timeout = "4s"'],
  ]);
  writeFileSync(join(folder, 'config.alloy'), settings);
}

/** Prometheus with its own settings, but it asks nginx.conf here in the place of pulse. */
function standInForPulse(folder: string) {
  const settings = changed('numbers', '/etc/prometheus/prometheus.yml', [
    ['scheme: https', 'scheme: http'],
    ['pulse.vyoh.gg', 'way-in:80'],
    ['credentials_file: /run/secrets/metrics-key', 'credentials: trial'],
    ['scrape_interval: 1m', 'scrape_interval: 5s'],
  ]);
  writeFileSync(join(folder, 'prometheus.yaml'), settings);
  // The names of src/server/metrics.ts in the pulse repo.
  const server = ['disk_free_bytes', 'disk_bytes', 'memory_available_bytes', 'memory_bytes'];
  const container = ['memory_bytes', 'memory_limit_bytes', 'cpu_seconds_total', 'restarts_total'];
  mkdirSync(join(folder, 'pulse'));
  writeFileSync(
    join(folder, 'pulse/metrics.txt'),
    [
      ...server.map((name) => `vyoh_server_${name}{server="trial"} 1\n`),
      ...container.map(
        (name) => `vyoh_container_${name}{server="trial",project="hello",container="app"} 1\n`,
      ),
    ].join(''),
  );
}

/** A system log in systemd's own form, because a laptop has none. */
function makeSystemLog(folder: string) {
  const start = (Date.now() - 60_000) * 1000;
  const entries = SYSTEM_LOG.map(({ program, line }, index) =>
    [
      `__CURSOR=${index}`,
      `__REALTIME_TIMESTAMP=${start + index}`,
      `__MONOTONIC_TIMESTAMP=${1 + index}`,
      `_BOOT_ID=${'1'.repeat(32)}`,
      `_MACHINE_ID=${'2'.repeat(32)}`,
      `SYSLOG_IDENTIFIER=${program}`,
      `MESSAGE=${line}`,
      '\n',
    ].join('\n'),
  );
  writeFileSync(join(folder, 'system.txt'), entries.join(''));
  mkdirSync(join(folder, 'journal'));
  const make = [
    'apt-get -qq update && apt-get -qq install -y systemd-journal-remote >/dev/null',
    'to=/w/journal/$(printf 2%.0s $(seq 32)) && mkdir $to',
    '/usr/lib/systemd/systemd-journal-remote -o $to/system.journal /w/system.txt',
    'chmod -R a+rwX /w/journal',
  ].join(' && ');
  docker('run', '--rm', '--volume', `${folder}:/w`, 'debian:13-slim', 'sh', '-c', make);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        address && typeof address === 'object' ? resolve(address.port) : reject(),
      );
    });
  });
}
