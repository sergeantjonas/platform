// One deploy in a process of its own, so a test can kill it halfway.
//
//   node tests/deploy-once.ts '{"project": …, "version": …, "stateDirectory": …}'

import { deploy } from '../src/deploy.ts';

const { project, version, stateDirectory } = JSON.parse(process.argv[2] ?? '');
const outcome = await deploy(project, version, { stateDirectory, log: console.log });
console.log(JSON.stringify(outcome));
