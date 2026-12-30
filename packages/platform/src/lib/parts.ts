// The pipeline of a project that checks in parts, with `testParts` or `pageParts` in its
// project file. It is made from the usual one, so the versions of the actions, and the job
// that deploys, are written down in one place.

import type { Project } from './project.ts';

/** In how many parts a project runs its tests, and in how many its page tests. */
export type Parts = Partial<Pick<Project, 'testParts' | 'pageParts'>>;

/** What one job of that pipeline checks. A share of the tests is `1/3`, and one of the page tests `page:1/3`. */
export type Part = 'checks' | 'image' | { of: 'tests' | 'page'; share: string };

export function readPart(text: string | undefined): Part | undefined {
  if (text === 'checks' || text === 'image') return text;
  const [, page, share, index, count] = /^(page:)?(([1-9]\d?)\/([1-9]\d?))$/.exec(text ?? '') ?? [];
  if (share === undefined || Number(index) > Number(count)) return undefined;
  return { of: page === undefined ? 'tests' : 'page', share };
}

/** The tag of an image that waits for the other jobs. Nothing deploys what has only this. */
export const UNCHECKED = 'unchecked';

const DEPLOY = '  # A job of its own, because every step of a job can get at its secrets';

// The usual pipeline has neither of these. Dependabot raises them in the pipeline of this
// repo only, and a test compares.
const UPLOAD = 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2';
const DOWNLOAD = 'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2';
const FILE = 'image.tar.zst';

const matrixOf = (count: number) => `    strategy:
      # One run then shows everything that is wrong.
      fail-fast: false
      matrix:
        share: [${Array.from({ length: count }, (_, index) => `${index + 1}/${count}`).join(', ')}]`;

const testsJob = (count: number, start: string) => `  tests:
    name: tests \${{ matrix.share }}
    runs-on: ubuntu-24.04
    timeout-minutes: 15
${matrixOf(count)}
    steps:
${start}
      - run: pnpm verify --part \${{ matrix.share }}

`;

/** The outputs of a job that builds the image, and the steps that hand it to the page tests. */
const HANDS_ON = {
  id: `      id: \${{ steps.save.outputs.id }}\n`,
  steps: `
      - id: save
        run: pnpm platform save "$RUNNER_TEMP/${FILE}"
      - uses: ${UPLOAD}
        with:
          name: image
          path: \${{ runner.temp }}/${FILE}
          compression-level: 0 # it is compressed already
          if-no-files-found: error
          overwrite: true # when the job is repeated
          retention-days: 7 # page tests that failed can be repeated for so long`,
};

const pageJob = (count: number, start: string, event: 'pull_request' | 'push') => {
  const [name, from] = event === 'push' ? ['uploaded', 'upload'] : ['page', 'image'];
  return `  ${name}:
    name: page \${{ matrix.share }}
    needs: ${from}
    if: github.event_name == '${event}'
    runs-on: ubuntu-24.04
    timeout-minutes: 15
${matrixOf(count)}
    steps:
${start}
      - uses: ${DOWNLOAD}
        with:
          name: image
          path: \${{ runner.temp }}
      - run: pnpm platform load "$RUNNER_TEMP/${FILE}" "$BUILT"
        env:
          BUILT: \${{ needs.${from}.outputs.id }}
      - run: pnpm verify --part page:\${{ matrix.share }}

`;
};

function jobs({ testParts, pageParts }: Parts, start: string, fetchOwnPackage: string): string {
  const tests = testParts === undefined ? [] : ['tests'];
  const checked = ['checks', ...tests, 'image', ...(pageParts === undefined ? [] : ['page'])];
  // A job that waits for one that was skipped is skipped too, also further on. So the page
  // tests after a merge are another job than those of a pull request.
  const after = ['checks', ...tests, 'upload', ...(pageParts === undefined ? [] : ['uploaded'])];
  const refused = checked.map((name) => `needs.${name}.result != 'success'`).join(' || ');
  const handsOn = pageParts === undefined ? { id: '', steps: '' } : HANDS_ON;
  return `jobs:
  # Everything but the ${testParts === undefined ? 'page tests' : 'tests'} and the image.
  checks:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
${start}
      - run: pnpm verify --part checks

${testParts === undefined ? '' : testsJob(testParts, start)}  # Apart from \`upload\`, because a job has the same rights for every event, and a pull
  # request must not be able to write images.
  image:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-24.04
    timeout-minutes: 15
${handsOn.id && `    outputs:\n${handsOn.id}`}    steps:
${start}
      - run: pnpm verify --part image${handsOn.steps}

${pageParts === undefined ? '' : `  # Each has the image that \`image\` built.\n${pageJob(pageParts, start, 'pull_request')}`}  # The merge rule on main asks for this job by name. GitHub takes a job that was
  # skipped for one that passed, so this one always runs, and asks for each result.
  verify:
    needs: [${checked.join(', ')}]
    if: always() && github.event_name == 'pull_request'
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - if: ${refused}
        run: exit 1

  # Does not wait for the tests, because a large image takes long. So it uploads one
  # that nothing can deploy yet. ${
    pageParts === undefined
      ? 'The image is the one this job just tested.'
      : 'The page tests get this same image from here.'
  }
  upload:
    if: github.event_name == 'push'
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    permissions:
      contents: read
      packages: write
    outputs:
      digest: \${{ steps.push.outputs.digest }}
${handsOn.id}    steps:
${start}
      - run: pnpm verify --part image${handsOn.steps}
      - run: echo "$TOKEN" | docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin
        env:
          TOKEN: \${{ github.token }}
      - id: push
        run: pnpm run push --unchecked

${pageParts === undefined ? '' : pageJob(pageParts, start, 'push')}  # Once every job passed, the image gets the tag of its commit, which is what a deploy
  # by hand looks for. It runs only our own package, as the job that deploys does.
  main:
    needs: [${after.join(', ')}]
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
}

/** The same project's pipeline, with its checks side by side. */
export function inParts(usual: string, parts: Parts): string {
  const [head, rest] = cut(usual, '\njobs:\n');
  const [before, deploy] = cut(rest, DEPLOY);
  // What every job starts with: the checkout and pnpm.
  const [, steps] = cut(before, '    steps:\n');
  const [start] = cut(steps, '\n      - run: pnpm verify\n');
  // What the job that deploys does before it has the key.
  const [, deploySteps] = cut(deploy, '    steps:\n');
  const [fetchOwnPackage] = cut(deploySteps, '\n      - run: node ');
  return `${head}\n${jobs(parts, start, fetchOwnPackage)}${DEPLOY}${deploy}`;
}

function cut(text: string, at: string): [string, string] {
  const index = text.indexOf(at);
  if (index < 0) throw new Error(`The usual pipeline has no ${JSON.stringify(at)}.`);
  return [text.slice(0, index), text.slice(index + at.length)];
}
