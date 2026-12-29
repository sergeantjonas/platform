import { expect, test } from 'vitest';
import { lacks, RULESETS, type Ruleset, type Wanted } from '../src/lib/rulesets.ts';

const wantedOf = (name: string) => RULESETS.find((one) => one.name === name) as Wanted;
/** As `launch` makes it. */
function made(name: string): Required<Ruleset> {
  const { branch, rules, exceptions = [] } = structuredClone(wantedOf(name));
  const conditions = { ref_name: { include: [branch], exclude: [] } };
  return { target: 'branch', conditions, rules, bypass_actors: exceptions };
}
const on = (include: string[], exclude: string[] = []) => ({
  conditions: { ref_name: { include, exclude } },
});
const without = (name: string, type: string) => ({
  rules: made(name).rules.filter((rule) => rule.type !== type),
});
const checks = (...asked: object[]) => ({
  rules: [
    ...without('main', 'required_status_checks').rules,
    { type: 'required_status_checks', parameters: { required_status_checks: asked } },
  ],
});
const verify = { context: 'verify', integration_id: 15368 };
const owner = { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'exempt' };
const keys = { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'exempt' };

test.each<[string, Partial<Ruleset>]>([
  ...RULESETS.map(({ name }): [string, Partial<Ruleset>] => [name, {}]),
  ['main', on(['refs/heads/main'])],
  ['main', on(['~ALL'])],
  ['main', on(['~ALL'], ['refs/heads/tmp'])],
  ['main', checks({ context: 'lint' }, verify)],
  ['main', { rules: [...made('main').rules, { type: 'required_linear_history' }] }],
  ['deploy-writers', { bypass_actors: [{ ...keys, actor_id: 1 }, owner] }],
])('%s with %j does what it has to', (name, change) => {
  expect(lacks({ ...made(name), ...change }, wantedOf(name))).toEqual([]);
});

test.each<[string, Partial<Ruleset>, string]>([
  ['main', without('main', 'required_status_checks'), 'does not ask for the check "verify"'],
  ['main', checks({ context: 'build' }), 'does not ask for the check "verify"'],
  [
    'main',
    checks({ context: 'verify' }),
    'takes the check "verify" from others than GitHub Actions',
  ],
  ['main', without('main', 'pull_request'), 'does not ask for a pull request'],
  ['main', without('main', 'non_fast_forward'), 'does not stop a forced push'],
  ['deploy', without('deploy', 'deletion'), 'does not stop someone from deleting the branch'],
  ['main', { target: 'tag' }, 'is not for the branch main'],
  ['main', on(['refs/heads/live']), 'is not for the branch main'],
  ['deploy', on(['~DEFAULT_BRANCH']), 'is not for the branch deploy'],
  ['main', { conditions: null }, 'is not for the branch main'],
  ['main', on(['~ALL'], ['refs/heads/main']), 'leaves out main'],
  ['main', on(['~ALL'], ['refs/heads/m*']), 'leaves out m*'],
  ['main', { bypass_actors: [owner] }, 'makes an exception for the owner'],
  ['main-writers', { bypass_actors: [owner, keys] }, 'makes an exception for deploy keys'],
  [
    'main-writers',
    { bypass_actors: [owner, { ...owner, actor_id: 4 }] },
    'makes an exception for RepositoryRole 4',
  ],
  ['deploy-writers', { bypass_actors: [owner] }, 'makes no exception for deploy keys'],
  [
    'main-writers',
    { bypass_actors: [{ ...owner, bypass_mode: 'always' }] },
    'has the exception for the owner as "always", and not as "exempt"',
  ],
])('%s with %j is told apart', (name, change, reason) => {
  expect(lacks({ ...made(name), ...change }, wantedOf(name))).toEqual([reason]);
});
