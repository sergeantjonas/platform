import { appendFileSync } from 'node:fs';
import { readClone } from './lib/clone.ts';
import { giveTag, imageName } from './lib/registry.ts';
import { CheckFailed, WrongUse } from './lib/run.ts';

/**
 * Gives the image that `push --unchecked` uploaded the tag of the checked-out commit,
 * once every other job passed. It loads no library, because its job installs none.
 */
export async function tag(args: string[]): Promise<void> {
  if (args.length > 0) throw new WrongUse('tag takes nothing: the pipeline gives it the digest.');
  const { name, repo, commit } = readClone();
  const image = imageName(repo, name);
  if (image === undefined || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new CheckFailed(
      'only a commit of a repo on GitHub, without other changes, has an image.',
    );
  }
  const { TOKEN: token = '', GITHUB_ACTOR: user = '', UPLOADED_DIGEST: digest = '' } = process.env;
  if (token === '') throw new CheckFailed('TOKEN is empty. The pipeline sets it.');
  await giveTag({ image, digest, tag: commit, user, token });
  console.log(`✓ ${image}:${commit} is ${digest}`);
  const outputs = process.env.GITHUB_OUTPUT;
  if (outputs) appendFileSync(outputs, `digest=${digest}\n`);
}
