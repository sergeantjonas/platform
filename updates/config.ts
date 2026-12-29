// What Renovate looks for, in this repo and in every project where the App
// `vyoh-updates` is installed. docs/updates.md says why. A project has no file for
// it, and one that it does have is ignored.

const PLATFORM = 'sergeantjonas/platform';
/** Gets our own packages at once, and the other projects a day later. */
const FIRST = 'sergeantjonas/hello';
const OURS = '@vyoh/**';

// From the form of `updates.yml`, for a run by hand. Empty in every other run.
const { EARLY, BRANCH } = process.env;
// The repos whose Node misses a security fix, from node.ts, such as
// `sergeantjonas/hello@26.15.1`. Empty when none does.
const behind = (process.env.NODE_BEHIND?.match(/\S+/g) ?? []).map((one) => one.split('@'));
const ANY_TIME = ['at any time'];
const MONDAYS = ['* * * * 1'];
// Both have to be true: a Monday, and one of the first seven days.
const FIRST_MONDAYS = ['* * 1-7 * 1'];

// With a prefix of its own, a try against another branch leaves the pull requests
// to main alone. Renovate would otherwise close them, or change where they go.
const branchPrefix = BRANCH ? 'updates-try/' : 'renovate/';

export default {
  platform: 'github',
  autodiscover: true,
  onboarding: false,
  requireConfig: 'ignored',
  ...(BRANCH && { baseBranchPatterns: [BRANCH] }),
  branchPrefix,
  branchPrefixOld: branchPrefix,
  // GitHub then signs each commit as one by the App.
  platformCommit: 'enabled',
  allowedCommands: ['^node /platform/updates/fit-drizzle\\.ts$'],

  // With `extends`, the groups in here would win from ours.
  globalExtends: [
    'config:recommended',
    ':semanticCommitTypeAll(chore)',
    ':semanticCommitScopeDisabled',
  ],
  semanticCommits: 'enabled',
  // It is an issue on GitHub, and the App has no right to those. Without it, nothing
  // would tell of a pull request that waits for one of these limits.
  dependencyDashboard: { enabled: false },
  prHourlyLimit: 0,
  prConcurrentLimit: 0,
  timezone: 'Europe/Brussels',
  schedule: EARLY === 'weekly' ? ANY_TIME : MONDAYS,
  minimumReleaseAge: '3 days',
  rebaseWhen: 'behind-base-branch',
  // Raises `^1.2.0` in package.json too. A change in the lockfile alone could not be
  // made again from package.json, and that is how a pull request is checked.
  rangeStrategy: 'bump',
  vulnerabilityAlerts: { rangeStrategy: 'bump' },
  // Would let pnpm change pnpm-workspace.yaml.
  toolSettings: { pnpmMinimumReleaseAgeExcludePrune: false },
  lockFileMaintenance: {
    enabled: true,
    schedule: EARLY === 'monthly' ? ANY_TIME : FIRST_MONDAYS,
    // It has no release date, so it would wait forever. pnpm itself leaves out what
    // is younger than a day.
    minimumReleaseAge: null,
  },

  // The App may not change workflows. Dependabot does that, here only.
  enabledManagers: ['npm', 'dockerfile', 'custom.regex'],
  customManagers: [
    {
      customType: 'regex',
      managerFilePatterns: ['/^packages/platform/src/lib/database\\.ts$/'],
      matchStrings: [
        "'(?<depName>postgres):(?<currentValue>[^@']+)@(?<currentDigest>sha256:[0-9a-f]{64})'",
      ],
      datasourceTemplate: 'docker',
      // The version of Alpine counts too, or the image would stay on an old one.
      versioningTemplate:
        'regex:^(?<major>\\d+)\\.(?<minor>\\d+)-alpine(?<patch>\\d+)\\.(?<build>\\d+)$',
    },
    {
      customType: 'regex',
      managerFilePatterns: ['/^monitoring/grafana/Dockerfile$/'],
      matchStrings: ['plugins install victoriametrics-logs-datasource (?<currentValue>\\S+)'],
      depNameTemplate: 'VictoriaMetrics/victorialogs-datasource',
      datasourceTemplate: 'github-releases',
      extractVersionTemplate: '^v(?<version>.+)$',
    },
  ],

  // A later rule wins.
  packageRules: [
    { matchManagers: ['npm'], matchUpdateTypes: ['patch'], groupName: 'libraries' },
    {
      // Below 1.0, a new middle number can break as much as a new major version.
      matchManagers: ['npm'],
      matchUpdateTypes: ['minor'],
      matchCurrentVersion: '>=1.0.0',
      groupName: 'libraries',
    },
    {
      matchDepTypes: ['packageManager', 'devEngines.runtime'],
      matchUpdateTypes: ['minor', 'patch'],
      groupName: 'node and pnpm',
    },
    // GitHub's alerts do not know Node, so this is what they do for a library, and only
    // for the version with the fix. pnpm still waits for Monday.
    ...behind.map(([repo = '', version]) => ({
      matchRepositories: [repo],
      matchDepTypes: ['devEngines.runtime'],
      allowedVersions: version,
      groupName: null,
      schedule: ANY_TIME,
      minimumReleaseAge: null,
    })),
    // What a project has to bring itself: raised only when the newest does not fit.
    { matchDepTypes: ['peerDependencies'], rangeStrategy: 'widen' },
    // The oldest Node that `pnpm create @vyoh` works on.
    { matchDepTypes: ['engines'], enabled: false },
    // Someone writes these by hand, with the reason beside it. They are in
    // pnpm-workspace.yaml, and in a project the bot changes only package.json and the
    // lockfile. An `enabled: true` in `vulnerabilityAlerts` would undo this.
    { matchDepTypes: ['pnpm-workspace.overrides'], enabled: false },

    // Only in this repo. The newest version by number can be a test build, and the tag
    // `rc` never is. Once 1.0 is out, this has to follow `latest`.
    {
      matchPackageNames: ['drizzle-orm', 'drizzle-kit'],
      groupName: 'drizzle',
      followTag: 'rc',
    },
    {
      matchDatasources: ['docker'],
      matchPackageNames: ['postgres'],
      // A newer major version cannot read the data of an older one.
      allowedVersions: '/^18\\./',
    },
    {
      matchDatasources: ['docker'],
      matchPackageNames: ['postgres', 'docker'],
      prBodyNotes: ['After the merge, `infra` needs the digest of the new deployer.'],
    },
    {
      matchDatasources: ['docker'],
      matchPackageNames: ['keycloak/keycloak', 'adorsys/keycloak-config-cli'],
      prBodyNotes: ['After the merge, `infra` needs the digest of the new Keycloak image.'],
    },
    {
      // Only quay.io has it, and that gives no release dates. The bot would wait for one
      // forever, without a word.
      matchDatasources: ['docker'],
      matchPackageNames: ['quay.io/oauth2-proxy/oauth2-proxy'],
      minimumReleaseAge: null,
      prBodyNotes: [
        'Merge it when [the release](https://github.com/oauth2-proxy/oauth2-proxy/releases) is three days old, or sooner for a security fix. The bot cannot see its date. After the merge, `infra` needs the digest of the new gate, on both servers.',
      ],
    },

    {
      matchFileNames: ['monitoring/**'],
      matchManagers: ['dockerfile', 'custom.regex'],
      prBodyNotes: ['After the merge, `infra` needs the new digest.'],
    },

    // Only in the projects.
    { matchRepositories: [`!${PLATFORM}`], matchManagers: ['!npm'], enabled: false },
    {
      // fit-drizzle.ts sets it, together with our own packages.
      matchRepositories: [`!${PLATFORM}`],
      matchPackageNames: ['drizzle-orm', 'drizzle-kit'],
      enabled: false,
    },
    {
      matchPackageNames: [OURS],
      groupName: 'platform',
      schedule: ANY_TIME,
      minimumReleaseAge: null,
      prBodyNotes: [
        'When `verify` stops at its first check, run `pnpm platform update` on this branch and push what it writes.',
      ],
      postUpgradeTasks: {
        commands: ['node /platform/updates/fit-drizzle.ts'],
        fileFilters: ['**/package.json', 'pnpm-lock.yaml'],
        executionMode: 'branch',
      },
    },
    {
      matchRepositories: [`!${FIRST}`],
      matchPackageNames: [OURS],
      minimumReleaseAge: '1 day',
    },
  ],
};
