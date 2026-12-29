import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { afterAll, beforeAll, expect, inject, test } from 'vitest';
import { docker, type Line, MARK, start, storesOf, until } from './stores.ts';
import { writeNumber } from './write-number.ts';

const project = inject('project');
const { address, logs, numbers } = storesOf(project);
const name = (own: string) => `${project}-${own}`;
const started = ['database', 'second', 'one-off', 'alone', 'visits', 'marks', 'counts'].map(name);

const UNCHANGED = [
  'fine? yes, basic things of 2026-12-29T12:34:56.789Z in version 1.2.3',
  'Server listening at http://localhost:2101/health, from std::fmt and Record::Base',
  'at run (/app/node_modules/.pnpm/fastify@5.6.1/lib/route.js:3:10), what?! foo?.bar',
];

// One line for each place that is masked.
const MARKED = [
  `GET /a?token=${MARK} from ::ffff:198.51.100.7, 198.51.100.8 and [2001:db8::7]:443`,
  `type="LOGIN_ERROR", ipAddress="2001:db8:0:0:0:0:0:7", username="${MARK} \\" ${MARK}"`,
  `Failed password for invalid user ${MARK} from 203.0.113.9 port 22 ssh2`,
  `Connection closed by authenticating user ${MARK} 203.0.113.9 port 22 [preauth]`,
  `Failed hostbased for ${MARK} from 203.0.113.9 port 22 ssh2`,
  `to https://a.vyoh.gg/cb?${MARK} and see /page?${MARK}`,
  JSON.stringify({ msg: `{"url":"/verify?${MARK}","set-cookie":["a=${MARK}","b=${MARK}"]}` }),
  `/start?${MARK} path=/x?${MARK} (/y?${MARK})`,
  `Cookie: prefs[theme]=${MARK}; sid=${MARK}`,
  `User ${MARK} from 203.0.113.9 not allowed because not listed in AllowUsers`,
  `error: maximum authentication attempts exceeded for ${MARK} from 203.0.113.9 port 22 ssh2`,
  `pam_unix(sshd:auth): authentication failure; rhost=203.0.113.9 user=${MARK}`,
  `Key (lower(email::text), name)=(${MARK}@example.org, ${MARK} (x)) already exists`,
  `Failing row contains (1, ${MARK}, null).`,
  `parameters: $1 = '${MARK}'`,
  `mail to ${MARK}@example.org or ${MARK}%40example.org`,
  `https://discord.com/api/webhooks/1/${MARK} and https://hc-ping.com/${MARK}`,
  `postgres://app:${MARK}@database:5432/app`,
  `authorization: Bearer ${MARK}`,
  `x-api-key: ${MARK} and alter role app password '${MARK}'`,
  JSON.stringify({ msg: `{"cookie":"a=${MARK}; b=${MARK}"} {"authorization":"Bearer ${MARK}"}` }),
  `AGE-SECRET-KEY-1${MARK.toUpperCase()}`,
  JSON.stringify({ level: 30, req: { url: `/b?c=${MARK}` }, msg: 'request completed' }),
  'to 2001:db8:: 2001:db9:: and ::1, x-forwarded-for:2001:db8::7 ip6:2001:db8::7',
  ...UNCHANGED,
];

beforeAll(() => {
  // With the name of this run: a collector sees every container of this machine, also those
  // of another run.
  const line = `echo a line of ${project}; sleep 600`;
  start(name('database'), { project: `${name('hello')}_database`, service: 'database' }, line);
  start(name('second'), { project: name('hello'), service: 'app', number: '2' }, line);
  start(name('one-off'), { project: name('hello'), service: 'app', oneOff: true }, line);
  start(name('alone'), {}, line);
  start(name('visits'), { project: 'engram-prod', service: 'web' }, line);
  const print = `echo ${Buffer.from(`${MARKED.join('\n')}\n`).toString('base64')} | base64 -d`;
  start(name('marks'), { project: name('marks'), service: 'app' }, `${print}; sleep 600`);
});

afterAll(() => {
  docker('rm', '--force', ...started);
});

test('a container has the name that pulse gives it', async () => {
  const query = `"a line of ${project}" | fields server, project, container`;
  const lines = await until(
    () => logs(query),
    (found) => found.length >= 4,
  );
  const names = lines.map((one) => `${one.project}/${one.container}`);
  // Those of nameOf() in deployer/src/pulse/containers.ts. Engram's list of visits is not there.
  expect(names.sort()).toEqual(
    ['hello/database', 'hello/app-2', `hello/${name('one-off')}`]
      .map(name)
      .concat(`docker/${name('alone')}`)
      .sort(),
  );
  expect(new Set(lines.map((one) => one.server))).toEqual(new Set(['trial']));
});

test('what is personal or secret stays on the server', async () => {
  const lines = await until(
    () => logs(`project:=${name('marks')} | sort by (_time)`),
    (found) => found.length === MARKED.length,
  );
  const text = (line: Line) => `${line._msg}${line['req.url'] ?? ''}`;
  expect(lines.map(text)).toEqual([
    'GET /a?[query] from [address]:[address], [address] and [[address]]:443',
    'type="LOGIN_ERROR", ipAddress="[address]", username="[name]"',
    'Failed password for [name] from [address] port 22 ssh2',
    'Connection closed by authenticating user [name] [address] port 22 [preauth]',
    'Failed hostbased for [name] from [address] port 22 ssh2',
    'to https://a.vyoh.gg/cb?[query] and see /page?[query]',
    '{"url":"/verify?[query]","set-cookie":[[key]]}',
    '/start?[query] path=/x?[query] (/y?[query]',
    'Cookie: [key]',
    'User [name] from [address] not allowed because not listed in AllowUsers',
    'error: maximum authentication attempts exceeded for [name] from [address] port 22 ssh2',
    'pam_unix(sshd:auth): authentication failure; rhost=[address] user=[name]',
    'Key (lower(email::text), name)=([values]) already exists',
    'Failing row contains ([values]).',
    'parameters: [values]',
    'mail to [mail] or [mail]',
    'https://discord.com/api/webhooks/[key] and https://hc-ping.com/[key]',
    'postgres://app:[key]@database:5432/app',
    'authorization: Bearer [key]',
    "x-api-key: [key] and alter role app password '[key]'",
    '{"cookie":"[key]"} {"authorization":"Bearer [key]"}',
    '[key]',
    'request completed/b?[query]',
    'to [address] [address] and [address], x-forwarded-for:[address] ip6:[address]',
    ...UNCHANGED,
  ]);
  expect(await logs(`~"(?i)${MARK}"`)).toEqual([]);
});

test('the system log arrives, without the commands of sudo and Ansible', async () => {
  const lines = await until(
    () => logs('program:* | sort by (_time)'),
    (found) => found.length >= 2,
  );
  expect(lines.map((one) => [one.program, one._msg])).toEqual([
    ['kernel', 'a line of the system log'],
    ['sshd-session', 'Invalid user [name] from [address] port 22'],
  ]);
});

test('each number that the console draws is there', async () => {
  for (const one of [
    'node_load1',
    'node_cpu_seconds_total{mode="idle"}',
    'node_memory_MemTotal_bytes',
    'node_memory_MemAvailable_bytes',
    'node_disk_read_bytes_total',
    'node_disk_written_bytes_total',
    'node_network_receive_bytes_total',
    'node_network_transmit_bytes_total',
  ]) {
    const found = await until(
      () => numbers(one),
      (values) => values.length > 0,
    );
    expect(found, one).not.toEqual([]);
  }
  expect(await numbers('node_network_receive_bytes_total{device=~"lo|veth.*|br-.*"}')).toEqual([]);
  // Another test restarts the collector, and right after that there is none for a moment.
  const labelled = await until(
    () => numbers('count by (server) (node_load1{server="trial",instance="trial"})'),
    (values) => values.length > 0,
  );
  expect(labelled).toEqual([1]);
});

test('nothing is missing or double after all kinds of stops', async () => {
  const script = 'i=0; while :; do i=$((i+1)); echo "count $i"; sleep 0.2; done';
  start(name('counts'), { project: name('counts'), service: 'app' }, script);
  const counted = `project:=${name('counts')} | stats count() n, count_uniq(_time) different`;
  await until(
    () => logs(counted),
    ([one]) => Number(one?.n) > 20,
  );
  docker('stop', '--time', '1', `${project}-way-in-1`);
  await wait(5000);
  // Long enough for the collector to see that it stands still.
  docker('stop', '--time', '0', name('counts'));
  await wait(10_000);
  docker('start', name('counts'));
  docker('start', `${project}-way-in-1`);
  // It does so by itself only with its next try, which can take half a minute.
  await until(
    () => logs(counted),
    ([one]) => Number(one?.different) > 60,
  );
  docker('restart', `${project}-collector-1`);
  await wait(3000);
  docker('stop', '--time', '0', name('counts'));
  const total = docker('logs', name('counts')).split('\n').length;
  const [end] = await until(
    () => logs(counted),
    ([one]) => Number(one?.n) >= total,
  );
  // A double would come a moment later.
  await wait(5000);
  const [last] = await logs(counted);
  expect(end).toEqual(last);
  expect(end).toEqual({ n: `${total}`, different: `${total}` });
});

test('Prometheus takes a number that comes hours late, also when another server went on', async () => {
  const to = `${address('numbers', 9090)}/api/v1/write`;
  const hour = 3_600_000;
  const now = Date.now();
  expect(await writeNumber(to, 'late', 'vyoh', 1, now)).toBe(204);
  expect(await writeNumber(to, 'late', 'vyoh-argus', 7, now - 7 * hour)).toBe(204);
  expect(await writeNumber(to, 'late', 'vyoh-argus', 9, now - 9 * hour)).toBe(400);
  expect(await numbers('last_over_time(late{server="vyoh-argus"}[8h])')).toEqual([7]);
});

test('the filter lets the collector ask only what it needs', () => {
  const id = docker('inspect', '--format', '{{.Id}}', name('alone'));
  const ask = (...args: string[]) =>
    docker(
      ...['run', '--rm', '--volume', `${project}_filter:/run/filter`, '--entrypoint', 'curl'],
      ...[
        'nginx:1.31.6-alpine',
        '--silent',
        '--output',
        '/dev/null',
        '--write-out',
        '%{http_code}',
      ],
      ...['--unix-socket', '/run/filter/docker.sock', ...args],
    );
  expect(ask('http://docker/containers/json')).toBe('200');
  expect(ask('--request', 'POST', `http://docker/containers/${id}/stop`)).toBe('403');
  // These only read too, but they give the settings of a container and any file in it.
  for (const path of ['json', 'archive?path=/etc/hosts', 'export', '../json/../../info']) {
    expect(ask('--path-as-is', `http://docker/containers/${id}/${path}`), path).toBe('403');
  }
  for (const path of ['images/json', 'containers/json/../../info', 'networks/x', 'v1.43/info']) {
    expect(ask('--path-as-is', `http://docker/${path}`), path).toBe('403');
  }
});

test('Grafana asks both stores, for each part of its pages', async () => {
  // The kernel under Docker on a Mac does not count it.
  const hasPressure = docker('exec', `${project}-grafana-1`, 'ls', '/proc').includes('pressure');
  const grafana = address('grafana', 3000);
  const post = (body: unknown, origin = grafana) =>
    fetch(`${grafana}/api/ds/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify(body),
    });
  await until(
    () =>
      fetch(`${grafana}/api/health`).then(
        ({ ok }) => ok,
        () => false,
      ),
    (ok) => ok,
  );
  expect((await post({}, 'https://elsewhere.example')).status).toBe(403);
  for (const page of ['servers', 'projects']) {
    const file = join(import.meta.dirname, `../grafana/pages/${page}.json`);
    const { panels } = JSON.parse(readFileSync(file, 'utf8'));
    for (const { title, datasource, targets } of panels) {
      const queries = targets.map((one: { expr: string }) => ({
        ...one,
        datasource,
        intervalMs: 60_000,
        maxDataPoints: 100,
        expr: one.expr
          .replaceAll('$__rate_interval', '4m')
          .replaceAll(/\$\{\w+:regex\}|\$(server|project)/g, '.*')
          .replaceAll('$search', '*'),
      }));
      const response = await post({ from: 'now-15m', to: 'now', queries });
      const { results } = (await response.json()) as { results: Record<string, unknown> };
      for (const result of Object.values(results)) {
        expect(result, `${page}: ${title}`).toMatchObject({ status: 200 });
      }
      // An empty answer is good too, so a name that nothing has would not show.
      for (const [metric] of JSON.stringify(targets).matchAll(/\b(?:node|vyoh)_\w+/g)) {
        if (metric.startsWith('node_pressure_') && !hasPressure) continue;
        const found = await until(
          () => numbers(metric),
          (values) => values.length > 0,
        );
        expect(found, `${page}: ${title}: ${metric}`).not.toEqual([]);
      }
    }
  }
});
