import { createServer } from 'node:http';
import { connect } from 'node:net';

// Later than a check takes, so these versions only break once they are live.
const { COMMIT, DEPLOY_NUMBER, DATABASE_URL } = process.env;
// Behind the command, for an image with several containers.
const FAULT = process.argv[2] ?? process.env.FAULT;
const BREAKS_AFTER_MS = 6_000;
let broken = FAULT === 'never healthy';

/** Whether something answers there. Signing in would need a driver. */
function databaseAnswers() {
  if (!DATABASE_URL || FAULT === 'ignores its database') return true;
  const { hostname: host, port } = new URL(DATABASE_URL);
  return new Promise((resolve) => {
    const socket = connect({ host, port: Number(port), timeout: 1_000 });
    const end = (answer) => {
      socket.destroy();
      resolve(answer);
    };
    socket.on('connect', () => end(true));
    // In the log, because it can be what makes a test fail.
    const fail = (why) => {
      console.error(new Date().toISOString(), why);
      end(false);
    };
    socket.on('timeout', () => fail('no answer from the database'));
    socket.on('error', (error) => fail(error.message));
  });
}

/** Whether the container `api` is there, and of the same version as this one. */
async function apiIsOurs() {
  if (FAULT !== 'asks the api') return true;
  try {
    // Within the three seconds that Docker gives a health check.
    const signal = AbortSignal.timeout(2_500);
    const answer = await fetch('http://api:3000/health', { signal });
    const { deployNumber } = await answer.json();
    if (deployNumber === Number(DEPLOY_NUMBER)) return true;
    console.error(`the api is of ${deployNumber}`);
  } catch (error) {
    console.error(`no answer from the api: ${error.message}`);
  }
  return false;
}

const server = createServer(async (_request, response) => {
  if (broken && FAULT === 'hangs') return;
  const isReady = (await databaseAnswers()) && (await apiIsOurs());
  const status = broken ? 500 : isReady ? 200 : 503;
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ commit: COMMIT, deployNumber: Number(DEPLOY_NUMBER) }));
});
// Healthy inside its container, and out of reach for everyone else.
const host = FAULT === 'is unreachable' ? '127.0.0.1' : '0.0.0.0';
server.listen(3000, host, () => console.log('started'));

if (FAULT === 'needs its database to run') {
  setInterval(async () => {
    // Twice, because on a busy machine one that is there can answer too late.
    if (!(await databaseAnswers()) && !(await databaseAnswers())) process.exit(1);
  }, 500);
}

if (FAULT === 'never gets its database back') hold();

/** Is broken for good once its database closes a connection. */
function hold() {
  const { hostname: host, port } = new URL(DATABASE_URL);
  const socket = connect({ host, port: Number(port) });
  // Postgres itself closes one that does not sign in, after a minute.
  let isOld = false;
  const renewed = setTimeout(() => {
    isOld = true;
    socket.destroy();
    hold();
  }, 20_000);
  socket.on('error', () => {});
  socket.on('end', () => socket.destroy());
  socket.on('close', () => {
    clearTimeout(renewed);
    if (!isOld) broken = true;
  });
}

setTimeout(() => {
  if (FAULT === 'crashes') {
    console.error('crashing');
    process.exit(3);
  }
  if (FAULT === 'hangs' || FAULT === 'turns unhealthy') broken = true;
}, BREAKS_AFTER_MS);

process.on('SIGTERM', () => {
  if (FAULT !== 'is slow to stop') process.exit(0);
});
