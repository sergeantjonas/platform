// One deploy in a process of its own, so a test can kill it halfway. Without a
// version it only does what a round does before that.
//
//   node tests/deploy-once.ts '{"project": …, "version": …, "folders": …, "secrets": …}'

import { deploy, resume } from '../src/deploy.ts';
import { restoreIfAsked } from '../src/restore.ts';

const { project, version, folders, secrets = {} } = JSON.parse(process.argv[2] ?? '');
const options = { ...folders, openSecrets: async () => ({ secrets }), log: console.log };
const outcome = version
  ? await deploy(project, version, options)
  : await restoreIfAsked(project, options, await resume(project, options));
console.log(JSON.stringify(outcome));
