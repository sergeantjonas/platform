import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import config from '../config.ts';

// Renovate checks how the settings are written, and says nothing when one of these
// no longer finds what it is for.

test('the image of the database is found, and its version is read', () => {
  const manager = config.customManagers.find((one) => 'versioningTemplate' in one);
  const file = 'packages/platform/src/lib/database.ts';
  const inside = (pattern = '') => new RegExp(pattern.replace(/^\/|\/$/g, ''));
  expect(file).toMatch(inside(manager?.managerFilePatterns[0]));

  const text = readFileSync(join(import.meta.dirname, '../..', file), 'utf8');
  const { depName, currentValue } = text.match(manager?.matchStrings[0] ?? '')?.groups ?? {};
  expect(depName).toBe('postgres');
  expect(currentValue).toMatch(
    new RegExp(manager?.versioningTemplate?.replace('regex:', '') ?? ''),
  );
  const rule = config.packageRules.find((rule) => rule.allowedVersions !== undefined);
  expect(currentValue).toMatch(inside(rule?.allowedVersions));
});

test('the rule for the image without release dates has the name that the gate uses', () => {
  const file = readFileSync(join(import.meta.dirname, '../../gate/Dockerfile'), 'utf8');
  const [, name = ''] = /^FROM (\S+oauth2-proxy):/m.exec(file) ?? [];
  const rule = config.packageRules.find(
    (one) => 'matchPackageNames' in one && one.matchPackageNames?.includes(name),
  );
  expect(rule?.minimumReleaseAge).toBeNull();
});

test('the version of the plugin in Grafana is found', () => {
  const manager = config.customManagers.find((one) => 'extractVersionTemplate' in one);
  const file = 'monitoring/grafana/Dockerfile';
  const text = readFileSync(join(import.meta.dirname, '../..', file), 'utf8');
  expect(file).toMatch(new RegExp(manager?.managerFilePatterns[0]?.slice(1, -1) ?? ''));
  const { currentValue } = text.match(manager?.matchStrings[0] ?? '')?.groups ?? {};
  expect(currentValue).toMatch(/^\d+\.\d+\.\d+$/);
});

test('Renovate may run the command that the settings name', () => {
  const [command] = config.packageRules.flatMap((rule) =>
    'postUpgradeTasks' in rule ? (rule.postUpgradeTasks?.commands ?? []) : [],
  );
  expect(command).toMatch(new RegExp(config.allowedCommands[0] ?? ''));
});

test('only a project whose Node misses a fix gets that version at once', async () => {
  onTestFinished(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  vi.stubEnv('NODE_BEHIND', 'me/notes@26.15.1');
  vi.resetModules();
  const { packageRules } = (await import('../config.ts')).default;
  // The later one wins.
  expect(packageRules.filter((rule) => rule.matchDepTypes?.includes('devEngines.runtime'))).toEqual(
    [
      expect.objectContaining({ groupName: 'node and pnpm' }),
      {
        matchRepositories: ['me/notes'],
        matchDepTypes: ['devEngines.runtime'],
        allowedVersions: '26.15.1',
        groupName: null,
        schedule: ['at any time'],
        minimumReleaseAge: null,
      },
    ],
  );
  expect(config.packageRules).toHaveLength(packageRules.length - 1);
});
