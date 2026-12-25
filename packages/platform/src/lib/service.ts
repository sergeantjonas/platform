// How the image of every project is run, as Compose describes it. The deployer
// starts projects on the server with exactly this, and `platform verify` tests
// an image with it, so a project that does not fit fails before it is merged.
//
// The deployer has no packages in its image. So this file imports nothing.

export const PORT = 3000;
export const MEMORY_MB = 256;

/** A new container has to turn healthy within this time. */
export const HEALTHY_WITHIN_SECONDS = 30;

// The images have no curl, and every project has Node. node:http and not fetch:
// it starts faster and takes half the memory, every five seconds.
const HEALTH_COMMAND = `node -e "require('node:http').get('http://127.0.0.1:${PORT}/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"`;

export function service(version: { image: string; deployNumber: number }) {
  return {
    image: version.image,
    environment: { DEPLOY_NUMBER: String(version.deployNumber) },
    // No swap on top of the memory, so a leak is killed and not slowed down.
    mem_limit: `${MEMORY_MB}m`,
    memswap_limit: `${MEMORY_MB}m`,
    cpus: 1,
    pids_limit: 128,
    cap_drop: ['ALL'],
    security_opt: ['no-new-privileges'],
    logging: { options: { 'max-size': '10m', 'max-file': '3' } },
    healthcheck: {
      test: ['CMD-SHELL', HEALTH_COMMAND],
      interval: '5s',
      timeout: '3s',
      retries: 3,
      // Asked every second while starting, so a good version is seen quickly.
      start_period: `${HEALTHY_WITHIN_SECONDS}s`,
      start_interval: '1s',
    },
  };
}
