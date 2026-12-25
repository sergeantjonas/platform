import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { WrongUse } from './lib/run.ts';

const TEXT = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt', '.xml', '.webmanifest']);

/**
 * Writes a .br and a .gz beside every text file of the built page, so the
 * server never compresses while answering.
 */
export function compress(args: string[]): void {
  const [root] = args;
  if (root === undefined || args.length > 1) {
    throw new WrongUse('Give the folder to compress, such as dist/web.');
  }

  let count = 0;
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !TEXT.has(extname(entry.name))) continue;
    const file = join(entry.parentPath, entry.name);
    const content = readFileSync(file);
    const variants = {
      '.br': brotliCompressSync(content, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
          [constants.BROTLI_PARAM_SIZE_HINT]: content.length,
        },
      }),
      '.gz': gzipSync(content, { level: constants.Z_BEST_COMPRESSION }),
    };
    for (const [extension, compressed] of Object.entries(variants)) {
      // A variant that is not smaller would only cost a file lookup.
      if (compressed.length < content.length) writeFileSync(file + extension, compressed);
    }
    count += 1;
  }
  console.log(`Compressed ${count} files in ${root}.`);
}
