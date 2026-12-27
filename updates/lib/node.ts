// Whether the Node of a project has every security fix of its line, such as 26.
//
// No list for programs has them all. nodejs.org's list of versions marks most, but not
// 26.15.1, which repaired a critical fault. A post about a fix names the version that has
// it, but not always, and only once someone has written it. So this reads both.

import { type Api, mustHave } from '../../packages/platform/src/lib/github.ts';
import { CheckFailed } from '../../packages/platform/src/lib/run.ts';
import { NODE_VERSIONS, plain } from './rules.ts';
import { compareVersions, parseVersion, type Version } from './versions.ts';

export const POSTS = 'https://nodejs.org/en/feed/vulnerability.xml';
const POST = 'https://nodejs.org/en/blog/vulnerability/';
/** Posts that name no version, and that someone has read: no project needs anything. */
const READ: string[] = [];

const DAY_MS = 86_400_000;
/** A post can have the date of the announcement, and the fix then comes later. */
const AFTER_MS = 14 * DAY_MS;
/** What came out longer before the post is what has the fault. */
const BEFORE_MS = 5 * DAY_MS;
/** Node announces most fixes about a week before, in the post that later names them. */
const ANNOUNCED = /will release new versions of/;
/** The announcement stays below it then. */
const RELEASED = /now available/;
/** What GitHub gives at once. */
const PAGE = 100;

export type World = {
  /** With the token of the App. */
  api: Api;
  /** The text at an address. Fails when there is none. */
  read: (address: string) => Promise<string>;
  now: () => number;
};
type Fix = { version: Version; source: string };
type Release = { version: Version; day: number; security: boolean };
type Project = { repo: string; node: Version; day: number };
export type Report = {
  projects: { repo: string; node: string; needs?: { version: string; source: string } }[];
  /** What could not be found out. With one of these, not all is well. */
  faults: string[];
  /** Fixes that are not there yet. */
  announced: string[];
};

/** Looks at every repo that has the App. With a branch, only at those that have it. */
export async function checkNode(world: World, branch = ''): Promise<Report> {
  const releases = readReleases(await world.read(NODE_VERSIONS));
  const { projects, faults } = findProjects(world.api, branch, releases);
  // What was fixed before the oldest of them came out is in all of them.
  const since = Math.min(...projects.map(({ day }) => day)) - AFTER_MS;
  const posts = readFeed(await world.read(POSTS)).filter(({ day }) => day >= since);
  const read = await Promise.all(posts.map((post) => readPost(post, releases, world)));

  const fixes: Fix[] = [
    ...read.flatMap(({ fixes = [] }) => fixes),
    ...releases.flatMap(({ version, security }) =>
      security ? [{ version, source: `https://nodejs.org/en/blog/release/v${version.text}` }] : [],
    ),
  ];
  return {
    projects: projects.map(({ repo, node }) => {
      const fix = newest(fixes, node);
      if (fix === undefined) return { repo, node: node.text };
      const { version, source } = fix;
      return { repo, node: node.text, needs: { version: version.text, source } };
    }),
    faults: [...faults, ...read.flatMap(({ fault = [] }) => fault)],
    announced: read.flatMap(({ announced = [] }) => announced),
  };
}

/** The newest fix in the line of this Node, when that is higher. */
function newest(fixes: Fix[], node: Version): Fix | undefined {
  return fixes
    .filter(({ version }) => version.numbers[0] === node.numbers[0])
    .filter(({ version }) => compareVersions(version, node) > 0)
    .reduce<Fix | undefined>(
      (best, fix) => (best && compareVersions(best.version, fix.version) >= 0 ? best : fix),
      undefined,
    );
}

function findProjects(
  api: Api,
  branch: string,
  releases: Release[],
): { projects: Project[]; faults: string[] } {
  const { total_count: total, repositories } = mustHave<{
    total_count: number;
    repositories: { full_name: string }[];
  }>(api, `installation/repositories?per_page=${PAGE}`);
  if (total !== repositories.length || total === 0) {
    throw new CheckFailed(
      `GitHub gives ${repositories.length} of the ${total} repos with the App.`,
    );
  }
  const projects: Project[] = [];
  const faults: string[] = [];
  for (const { full_name: repo } of repositories) {
    const at = branch && `?ref=${encodeURIComponent(branch)}`;
    const file = api<{ content: string }>(`repos/${repo}/contents/package.json${at}`);
    if (file === undefined && branch) continue;
    const node = readNode(file?.content);
    const day = releases.find(({ version }) => version.text === node?.text)?.day;
    if (node === undefined) faults.push(`${repo} names no exact Node in devEngines.runtime.`);
    else if (day === undefined)
      faults.push(`${repo} runs Node ${node.text}, which nodejs.org does not have.`);
    else projects.push({ repo, node, day });
  }
  if (projects.length + faults.length === 0) {
    throw new CheckFailed(`No repo with the App has a branch ${branch}.`);
  }
  return { projects, faults };
}

function readNode(content = ''): Version | undefined {
  try {
    const { devEngines } = JSON.parse(Buffer.from(content, 'base64').toString('utf8'));
    const { name, version } = devEngines.runtime;
    return name === 'node' ? parseVersion(String(version)) : undefined;
  } catch {
    return undefined;
  }
}

const otherForm = (address: string) =>
  new CheckFailed(`${address} has another form than this knows.`);

function readReleases(text: string): Release[] {
  let all: unknown;
  try {
    all = JSON.parse(text);
  } catch {}
  if (!Array.isArray(all) || all.length === 0) throw otherForm(NODE_VERSIONS);
  return all.map((one) => {
    const version = parseVersion(String(one?.version).replace(/^v/, ''));
    const day = Date.parse(one?.date);
    if (version === undefined || Number.isNaN(day) || typeof one.security !== 'boolean') {
      throw otherForm(NODE_VERSIONS);
    }
    return { version, day, security: one.security };
  });
}

type Post = { address: string; day: number };

function readFeed(text: string): Post[] {
  const posts = text.split('<item').slice(1);
  if (posts.length === 0) throw otherForm(POSTS);
  return posts.map((post) => {
    const address = /<link>([^<]*)<\/link>/.exec(post)?.[1] ?? '';
    const day = Date.parse(/<pubDate>([^<]*)<\/pubDate>/.exec(post)?.[1] ?? '');
    if (!address.startsWith(POST) || Number.isNaN(day)) throw otherForm(POSTS);
    return { address, day };
  });
}

/** One that cannot be read does not hide what the others say. */
async function readPost(
  { address, day }: Post,
  releases: Release[],
  { read, now }: World,
): Promise<{ fixes?: Fix[]; fault?: string; announced?: string }> {
  try {
    // The menu of every page links to the newest version, with a fix or without.
    const text = /<main[\s>][\s\S]*<\/main>/.exec(await read(address))?.[0];
    if (text === undefined) throw otherForm(address);
    const named = new Set(text.match(/\d+\.\d+\.\d+/g));
    // It can also name versions with the fault, such as the first and the last one.
    const fixes = releases
      .filter(
        (one) =>
          named.has(one.version.text) && one.day >= day - BEFORE_MS && one.day <= day + AFTER_MS,
      )
      .map(({ version }) => ({ version, source: address }));
    if (fixes.length > 0) return { fixes };
    if (READ.includes(address.slice(POST.length))) return {};
    const announced = ANNOUNCED.test(text) && !RELEASED.test(text);
    if (announced && now() - day <= AFTER_MS) return { announced: address };
    throw new CheckFailed(
      `${address} names no version with a fix. What to do is in updates/README.md.`,
    );
  } catch (error) {
    return { fault: plain((error as Error).message) };
  }
}

export const isFine = ({ projects, faults }: Report) =>
  faults.length === 0 && projects.every(({ needs }) => needs === undefined);

/** The answer in full, as text. */
export function describe({ projects, faults, announced }: Report): string {
  return [
    ...projects.map(({ repo, node, needs }) =>
      needs
        ? `✗ ${repo} runs Node ${node}, and needs ${needs.version}: ${needs.source}`
        : `✓ ${repo} runs Node ${node}, which has every known security fix.`,
    ),
    ...faults.map((fault) => `✗ ${fault}`),
    ...announced.map((address) => `Announced, and not there yet: ${address}`),
  ].join('\n');
}
