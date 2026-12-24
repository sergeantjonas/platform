import { createServer } from 'node:http';

// Later than a check takes, so these versions only break once they are live.
const { FAULT, COMMIT, DEPLOY_NUMBER } = process.env;
const BREAKS_AFTER_MS = 6_000;
let broken = FAULT === 'never healthy';

const server = createServer((_request, response) => {
  if (broken && FAULT === 'hangs') return;
  response.writeHead(broken ? 500 : 200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ commit: COMMIT, deployNumber: Number(DEPLOY_NUMBER) }));
});
// Healthy inside its container, and out of reach for everyone else.
const host = FAULT === 'is unreachable' ? '127.0.0.1' : '0.0.0.0';
server.listen(3000, host, () => console.log('started'));

setTimeout(() => {
  if (FAULT === 'crashes') {
    console.error('crashing');
    process.exit(3);
  }
  if (FAULT === 'hangs' || FAULT === 'turns unhealthy') broken = true;
}, BREAKS_AFTER_MS);

process.on('SIGTERM', () => process.exit(0));
