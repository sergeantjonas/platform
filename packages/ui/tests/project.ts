// Makes a small project outside this repo, with this package as npm would send it, and
// builds its page in each way that the tests ask for. Playwright runs it before them.

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PACKAGE = join(import.meta.dirname, '..');
const SETTINGS = join(PACKAGE, '../platform/settings');
const TEMPLATE = join(PACKAGE, '../create/template');

const neutral = readFileSync(join(PACKAGE, 'looks/neutral.css'), 'utf8');
/** The look file of each build. */
const LOOKS = {
  platform: '@import "@vyoh/ui/looks/platform.css";',
  neutral,
  'only-dark': `/* Not \`--only-mode: light\`. */ ${neutral}
    :root { --only-mode: dark; --only-mode-because: "It is a cinema."; }`,
  'without-plugin': neutral,
};
export type Build = keyof typeof LOOKS;

/** Where the project and its builds are, for the tests. */
export const folderOfProject = () => process.env.UI_PROJECT ?? '';

export default function makeProject(): () => void {
  const folder = mkdtempSync(join(tmpdir(), 'ui-'));
  const remove = () => rmSync(folder, { recursive: true, force: true });
  try {
    const project = join(folder, 'project');
    run('pnpm', ['pack', '--pack-destination', folder], PACKAGE);
    const packed = readdirSync(folder).find((file) => file.endsWith('.tgz'));

    cpSync(join(import.meta.dirname, 'project'), project, { recursive: true });
    cpSync(join(TEMPLATE, '_pnpm-workspace.yaml'), join(project, 'pnpm-workspace.yaml'));
    change(join(project, 'tsconfig.json'), '../../../platform/settings', SETTINGS);
    const { devDependencies } = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8'));
    const { typescript } = JSON.parse(
      readFileSync(join(PACKAGE, '../../package.json'), 'utf8'),
    ).devDependencies;
    const manifest = {
      private: true,
      type: 'module',
      devDependencies: { ...devDependencies, typescript, '@vyoh/ui': `file:../${packed}` },
    };
    writeFileSync(join(project, 'package.json'), JSON.stringify(manifest));
    // Without a lockfile, as for someone who starts today. So a new version of a library
    // that ours bring along can fail here without a change in this repo.
    run('pnpm', ['install', '--prefer-offline'], project);
    run('pnpm', ['exec', 'tsc'], project);
    cpSync(join(project, 'vite.config.ts'), join(project, 'vite.without.ts'));
    change(join(project, 'vite.without.ts'), ", ui({ look: 'src/look.css' })", '');

    for (const [name, look] of Object.entries(LOOKS)) {
      writeFileSync(join(project, 'src/look.css'), look);
      const config = name === 'without-plugin' ? 'vite.without.ts' : 'vite.config.ts';
      run(
        'pnpm',
        ['exec', 'vite', 'build', '--config', config, '--outDir', join(folder, 'builds', name)],
        project,
      );
    }
  } catch (error) {
    remove();
    throw error;
  }
  process.env.UI_PROJECT = folder;
  return remove;
}

function change(file: string, from: string, to: string): void {
  const text = readFileSync(file, 'utf8');
  if (!text.includes(from)) throw new Error(`${file} has no \`${from}\`.`);
  writeFileSync(
    file,
    text.replace(from, () => to),
  );
}

/** What it prints is only shown when it fails. */
function run(command: string, args: string[], cwd: string): void {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (status !== 0) {
    const said = [error?.message, stdout, stderr].filter(Boolean).join('\n');
    throw new Error(`${command} ${args.join(' ')} failed:\n${said}`);
  }
}
