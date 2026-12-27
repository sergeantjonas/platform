// Stands in for a slow mirror: passes everything on, at so many kB per second.
import { createServer, get } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
const rate = Number(process.argv[2]) * 1000;
createServer((q, s) => {
  get(`http://azure.archive.ubuntu.com${q.url}`, { headers: { ...q.headers, host: 'azure.archive.ubuntu.com' } }, async (r) => {
    s.writeHead(r.statusCode, r.headers);
    for await (const part of r) for (let i = 0; i < part.length; i += 8192) { s.write(part.subarray(i, i + 8192)); await sleep((8192 / rate) * 1000); }
    s.end();
  }).on('error', () => s.destroy());
}).listen(8099, '127.0.0.1');
