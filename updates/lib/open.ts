// Every open pull request of the bot, one after the other. The run in the morning
// does this too, so that its answers can be compared with what a person decides.

import type { Api } from '../../packages/platform/src/lib/github.ts';
import { CheckFailed } from '../../packages/platform/src/lib/run.ts';
import type { Verdict } from './judge.ts';
import { BOT, plain } from './rules.ts';

type Place = { repo: string; number: number };
type Answer = Place & ({ verdict: Verdict } | { fault: string });

/** In every public repo of the owner: which ones have the App, only the App may ask. */
export function findOpen(api: Api, owner: string): Place[] {
  const repos = readAll<{ full_name: string }>(api, `users/${owner}/repos?type=owner`);
  return repos.flatMap(({ full_name: repo }) =>
    readAll<{ number: number; user: { id: number } }>(api, `repos/${repo}/pulls?state=open`)
      .filter(({ user }) => user.id === BOT.id)
      .map(({ number }) => ({ repo, number })),
  );
}

const PAGE = 100;

function readAll<T>(api: Api, path: string): T[] {
  const all: T[] = [];
  for (let page = 1; ; page += 1) {
    const found = api<T[]>(`${path}&per_page=${PAGE}&page=${page}`);
    if (found === undefined) throw new CheckFailed(`GitHub has no ${path}.`);
    all.push(...found);
    if (found.length < PAGE) return all;
  }
}

/** One that cannot be judged does not stop the others. */
export async function judgeAll(
  places: Place[],
  judge: (repo: string, number: number) => Promise<Verdict>,
): Promise<Answer[]> {
  const answers: Answer[] = [];
  for (const place of places) {
    try {
      answers.push({ ...place, verdict: await judge(place.repo, place.number) });
    } catch (error) {
      answers.push({ ...place, fault: plain((error as Error).message) });
    }
  }
  return answers;
}

/** The answer in full, as text. */
export function describe({ repo, number, commit, raises, findings, yes }: Verdict): string {
  const versions = raises.map(({ name, from, to }) => `  ${name} ${from.text} → ${to.text}`);
  const rules = findings.flatMap(({ about, problems }) => [
    `${problems.length === 0 ? '✓' : '✗'} ${about}`,
    ...problems.map((problem) => `  - ${problem}`),
  ]);
  // The text in the commit is how a yes that someone agreed with is found again.
  const merge = `gh pr merge ${number} --repo ${repo} --squash --match-head-commit ${commit} --body "${AGREED}"`;
  const end = yes
    ? `Yes. When you agree, this merges exactly the commit that was judged:\n  ${merge}`
    : 'No. A person has to look at what is marked with ✗.';
  const head = `https://github.com/${repo}/pull/${number}\nCommit ${commit}`;
  return [head, ...(versions.length > 0 ? [versions.join('\n')] : []), rules.join('\n'), end].join(
    '\n\n',
  );
}

const AGREED = 'pnpm judge said yes';

/** All answers, for the page of the run on GitHub. */
export function summarize(answers: Answer[]): string {
  const title = '## What `pnpm judge` says\n';
  if (answers.length === 0) return `${title}\nThe bot has no open pull request.\n`;
  const rows = answers.map((answer) => {
    const { repo, number } = answer;
    const [word, commit] =
      'verdict' in answer
        ? [answer.verdict.yes ? '**yes**' : 'no', `\`${answer.verdict.commit}\``]
        : ['could not be judged', ''];
    return `| [${repo} ${number}](https://github.com/${repo}/pull/${number}) | ${word} | ${commit} |`;
  });
  // As plain text, because a name or a version in it can come from someone else.
  const texts = answers.map((answer) => {
    const text = 'verdict' in answer ? describe(answer.verdict) : answer.fault;
    return `### ${answer.repo} ${answer.number}\n\n\`\`\`\`text\n${text}\n\`\`\`\`\n`;
  });
  const table = ['| Pull request | Answer | Commit |', '| --- | --- | --- |', ...rows].join('\n');
  return `${title}\n${table}\n\n${texts.join('\n')}`;
}
