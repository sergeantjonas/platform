// The pipeline of a project that checks in parts, with `testParts` in its project file.
// It is made from the usual one, so the versions of the actions, and the job that
// deploys, are written down in one place.

/** What one job of that pipeline checks: a share of the tests is written as `1/3`. */
export type Part = 'checks' | 'image' | { share: string };

export function readPart(text: string | undefined): Part | undefined {
  if (text === 'checks' || text === 'image') return text;
  const [, index, count] = /^([1-9]\d?)\/([1-9]\d?)$/.exec(text ?? '') ?? [];
  if (text === undefined || Number(index) > Number(count) || index === undefined) return undefined;
  return { share: text };
}

/** The tag of an image that waits for the other jobs. Nothing deploys what has only this. */
export const UNCHECKED = 'unchecked';

const DEPLOY = '  # A job of its own, because every step of a job can get at its secrets';

const jobs = (count: number, start: string, fetchOwnPackage: string) => `jobs:
  # Everything but the tests and the image.
  checks:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
${start}
      - run: pnpm verify --part checks

  tests:
    name: tests \${{ matrix.share }}
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    strategy:
      # One run then shows everything that is wrong.
      fail-fast: false
      matrix:
        share: [${Array.from({ length: count }, (_, index) => `${index + 1}/${count}`).join(', ')}]
    steps:
${start}
      - run: pnpm verify --part \${{ matrix.share }}

  # Apart from \`upload\`, because a job has the same rights for every event, and a pull
  # request must not be able to write images.
  image:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
${start}
      - run: pnpm verify --part image

  # The merge rule on main asks for this job by name. GitHub takes a job that was
  # skipped for one that passed, so this one always runs, and asks for each result.
  verify:
    needs: [checks, tests, image]
    if: always() && github.event_name == 'pull_request'
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - if: needs.checks.result != 'success' || needs.tests.result != 'success' || needs.image.result != 'success'
        run: exit 1

  # Does not wait for the tests, because a large image takes long. So it uploads one
  # that nothing can deploy yet. The image is the one this job just tested.
  upload:
    if: github.event_name == 'push'
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    permissions:
      contents: read
      packages: write
    outputs:
      digest: \${{ steps.push.outputs.digest }}
    steps:
${start}
      - run: pnpm verify --part image
      - run: echo "$TOKEN" | docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin
        env:
          TOKEN: \${{ github.token }}
      - id: push
        run: pnpm run push --unchecked

  # Once every job passed, the image gets the tag of its commit, which is what a deploy
  # by hand looks for. It runs only our own package, as the job that deploys does.
  main:
    needs: [checks, tests, upload]
    if: github.event_name == 'push'
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    permissions:
      contents: read
      packages: write
    outputs:
      digest: \${{ steps.tag.outputs.digest }}
    steps:
${fetchOwnPackage}
      - id: tag
        run: node "$RUNNER_TEMP/package/dist/cli.js" tag
        env:
          TOKEN: \${{ github.token }}
          UPLOADED_DIGEST: \${{ needs.upload.outputs.digest }}

`;

/** The same project's pipeline, with its checks side by side. */
export function inParts(usual: string, count: number): string {
  const [head, rest] = cut(usual, '\njobs:\n');
  const [before, deploy] = cut(rest, DEPLOY);
  // What every job starts with: the checkout and pnpm.
  const [, steps] = cut(before, '    steps:\n');
  const [start] = cut(steps, '\n      - run: pnpm verify\n');
  // What the job that deploys does before it has the key.
  const [, deploySteps] = cut(deploy, '    steps:\n');
  const [fetchOwnPackage] = cut(deploySteps, '\n      - run: node ');
  return `${head}\n${jobs(count, start, fetchOwnPackage)}${DEPLOY}${deploy}`;
}

function cut(text: string, at: string): [string, string] {
  const index = text.indexOf(at);
  if (index < 0) throw new Error(`The usual pipeline has no ${JSON.stringify(at)}.`);
  return [text.slice(0, index), text.slice(index + at.length)];
}
