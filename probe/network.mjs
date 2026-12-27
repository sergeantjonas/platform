// Loads pages in Chromium's shell while interfaces come and go beside it, as Docker's do on the host.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../keycloak/package.json', import.meta.url))('@playwright/test');
const mode = process.argv[2];
const args = (process.argv[3] ?? '').split(',').filter(Boolean);
const sh = (c) => execFileSync('sh', ['-c', c], { stdio: 'pipe' }).toString();
const server = createServer().on('connect', (q, socket) => { socket.on('error', () => {});
  // A slow answer to CONNECT keeps the browser in the middle of connecting.
  setTimeout(() => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 2\r\n\r\nhi')); }, 150); });
server.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const { port } = server.address();
const browser = await chromium.launch({ args, proxy: { server: `http://127.0.0.1:${port}` } });
const page = await browser.newPage();
let stop = false;
const changes = (async () => {
  if (mode === 'none') return;
  while (!stop) await run('docker run --rm postgres:18-alpine sleep 2');
})();
function run(c) { return new Promise((r, j) => spawn('sh', ['-c', c], { stdio: 'inherit' }).on('exit', (code) => (code ? j(new Error(c)) : r()))); }
const errors = {};
setTimeout(() => { if (mode !== 'none') console.log(mode, sh('ip -br addr | grep veth || true; sysctl net.ipv6.conf.default.disable_ipv6').replace(/\s+/g, ' ')); }, 1800);
let good = 0;
const end = Date.now() + 45_000;
while (Date.now() < end) {
  try { await page.goto(`https://a${good}.vyoh.gg/`); good++; }
  catch (e) { const k = /net::\w+/.exec(e.message)?.[0] ?? e.message.slice(0, 80); errors[k] = (errors[k] ?? 0) + 1; }
}
stop = true; await changes; await browser.close(); server.close();
console.log(mode, args.join(' '), 'good', good, 'errors', JSON.stringify(errors));
// all
