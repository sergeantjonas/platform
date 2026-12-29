// The rules on GitHub that guard the branches of a project, and whether one that is
// there still does what it has to. `launch` makes them, and changes none that is there.

// GitHub Actions, so nothing else can report a green `verify`.
const ACTIONS = 15368;
const NEVER_GONE: Rule[] = [{ type: 'deletion' }, { type: 'non_fast_forward' }];
// With `always` in the place of `exempt`, GitHub shows every pull request of the
// owner as blocked, and `gh pr merge` refuses it.
const OWNER: Actor = { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'exempt' };
const DEPLOY_KEYS: Actor = { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'exempt' };

type StatusCheck = { context: string; integration_id?: number | null };
type Rule = { type: string; parameters?: Record<string, unknown> };
type Actor = { actor_id: number | null; actor_type: string; bypass_mode: string };

/** What GitHub says of one ruleset. In the list of a repo it leaves out most of this. */
export type Ruleset = {
  target: string;
  conditions?: { ref_name?: { include: string[]; exclude: string[] } } | null;
  rules?: Rule[];
  bypass_actors?: Actor[];
};
export type Wanted = { name: string; branch: string; rules: Rule[]; exceptions?: Actor[] };

export const RULESETS: Wanted[] = [
  {
    name: 'main',
    branch: '~DEFAULT_BRANCH',
    rules: [
      ...NEVER_GONE,
      {
        type: 'pull_request',
        parameters: {
          // Nobody can approve their own pull request.
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: false,
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          required_status_checks: [{ context: 'verify', integration_id: ACTIONS }],
          strict_required_status_checks_policy: false,
        },
      },
    ],
  },
  // Without its history the deploy numbers start again, and the server refuses
  // a number it has had.
  { name: 'deploy', branch: 'refs/heads/deploy', rules: NEVER_GONE },
  // An exception to a ruleset is one to all of its rules, so who may write is in
  // rulesets of its own, and the two above hold for the owner too.
  {
    name: 'main-writers',
    branch: '~DEFAULT_BRANCH',
    rules: [{ type: 'update' }],
    exceptions: [OWNER],
  },
  {
    name: 'deploy-writers',
    branch: 'refs/heads/deploy',
    rules: [{ type: 'creation' }, { type: 'update' }],
    exceptions: [OWNER, DEPLOY_KEYS],
  },
];

const MEANING: Record<string, string> = {
  deletion: 'does not stop someone from deleting the branch',
  non_fast_forward: 'does not stop a forced push',
  pull_request: 'does not ask for a pull request',
  update: 'lets everyone who can write change the branch',
  creation: 'lets everyone who can write make the branch',
};

/**
 * What a ruleset of that name does not do, and has to. More than that is fine: someone
 * can ask for a second check, or for the newest `main`. A pattern for branches is not
 * worked out: it is named, so that someone looks.
 */
export function lacks(found: Ruleset, { branch, rules, exceptions = [] }: Wanted): string[] {
  const { include = [], exclude = [] } = found.conditions?.ref_name ?? {};
  // `launch` only goes on when the default branch is `main`.
  const names = [branch, '~ALL', ...(branch === '~DEFAULT_BRANCH' ? ['refs/heads/main'] : [])];
  const isForBranch = found.target === 'branch' && include.some((name) => names.includes(name));
  const left = exclude.filter((name) => names.includes(name) || name.includes('*'));
  const actors = found.bypass_actors ?? [];
  return [
    ...(isForBranch ? [] : [`is not for the branch ${short(branch)}`]),
    ...(left.length > 0 ? [`leaves out ${left.map(short).join(' and ')}`] : []),
    ...rules.flatMap((rule) => lacksRule(found.rules ?? [], rule)),
    ...actors
      .filter((actor) => !exceptions.some((one) => isSameActor(one, actor)))
      .map((actor) => `makes an exception for ${nameOf(actor)}`),
    ...exceptions.flatMap((wanted) => {
      const actor = actors.find((one) => isSameActor(one, wanted));
      if (actor === undefined) return [`makes no exception for ${nameOf(wanted)}`];
      if (actor.bypass_mode === wanted.bypass_mode) return [];
      return [
        `has the exception for ${nameOf(wanted)} as "${actor.bypass_mode}", and not as "${wanted.bypass_mode}"`,
      ];
    }),
  ];
}

function lacksRule(rules: Rule[], { type, parameters }: Rule): string[] {
  // Two of one kind both count.
  const there = rules.filter((rule) => rule.type === type);
  if (type !== 'required_status_checks') return there.length > 0 ? [] : [MEANING[type] ?? type];
  const checks = there.flatMap(checksOf);
  return checksOf({ type, ...(parameters && { parameters }) }).flatMap((wanted) => {
    const named = checks.filter(({ context }) => context === wanted.context);
    if (named.length === 0) return [`does not ask for the check "${wanted.context}"`];
    if (named.some((one) => one.integration_id === wanted.integration_id)) return [];
    return [`takes the check "${wanted.context}" from others than GitHub Actions`];
  });
}

const checksOf = ({ parameters }: Rule) =>
  (parameters?.required_status_checks ?? []) as StatusCheck[];

// There is no way to name one deploy key: this kind is all of them.
const isSameActor = (one: Actor, other: Actor) =>
  one.actor_type === other.actor_type &&
  (one.actor_type === DEPLOY_KEYS.actor_type || one.actor_id === other.actor_id);

function nameOf(actor: Actor): string {
  if (isSameActor(actor, OWNER)) return 'the owner';
  if (isSameActor(actor, DEPLOY_KEYS)) return 'deploy keys';
  return `${actor.actor_type} ${actor.actor_id}`;
}

const short = (branch: string) =>
  branch === '~DEFAULT_BRANCH' ? 'main' : branch.replace('refs/heads/', '');
