// Tells what changed in the pictures of the parts. For a run with differences it leaves
// two things in `differences`, which the pipeline uploads:
//
// - `differences.html`, one page with the approved picture, the new one and where they differ
// - `new`, the new pictures under the names of the approved ones, for approve.ts

import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';

const PACKAGE = join(import.meta.dirname, '..');
const FOLDER = join(PACKAGE, 'differences');

export default class Differences implements Reporter {
  private approved = new Set<string>();
  private changed: { name: string; pictures: [caption: string, file: string][] }[] = [];

  onBegin(): void {
    rmSync(FOLDER, { recursive: true, force: true });
    // Playwright writes a picture that is not there yet beside the approved ones.
    this.approved = new Set(readdirSync(join(PACKAGE, 'tests/pictures')));
  }

  onTestEnd(_test: TestCase, { attachments }: TestResult): void {
    const find = (kind: string) =>
      attachments.find(({ name }) => name.endsWith(`-${kind}.png`))?.path;
    const [approved, now, difference] = [find('expected'), find('actual'), find('diff')];
    if (!approved || !now) return;

    const name = basename(approved);
    mkdirSync(join(FOLDER, 'new'), { recursive: true });
    copyFileSync(now, join(FOLDER, 'new', name));
    const pictures: [string, string][] = this.approved.has(name) ? [['Approved', approved]] : [];
    pictures.push(['Now', now]);
    if (difference) pictures.push(['Where they differ, in red', difference]);
    this.changed.push({ name, pictures });
  }

  onEnd(): void {
    if (this.changed.length === 0) return;
    this.changed.sort((one, other) => one.name.localeCompare(other.name));
    writeFileSync(join(FOLDER, 'differences.html'), this.page());
    const names = this.changed.map(({ name }) => `  ${name}`).join('\n');
    console.log(`\nOther than the approved pictures, or new:\n${names}`);
    console.log('The summary of the run links to them. If they are right, on the laptop:');
    console.log('  pnpm --filter @vyoh/ui run approve\n');
  }

  private page(): string {
    const sections = this.changed.map(({ name, pictures }) => {
      const figures = pictures.map(
        ([caption, file]) =>
          `<figure><figcaption>${caption}</figcaption><img alt="" src="data:image/png;base64,${readFileSync(file, 'base64')}"></figure>`,
      );
      const isNew = this.approved.has(name) ? '' : ' (new)';
      return `<h2>${name}${isNew}</h2>${figures.join('')}`;
    });
    return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Pictures that differ</title>
<style>
  :root { color-scheme: light dark; font: 1rem/1.5 system-ui, sans-serif; }
  body { max-width: 60rem; margin: 0 auto; padding: 1rem; }
  figure { margin: 0 0 1rem; }
  img { display: block; max-width: 100%; border: 1px solid #8888; }
</style>
<h1>Pictures that differ</h1>
${sections.join('\n')}
</html>
`;
  }
}
