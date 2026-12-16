// Entry for make.fun's daily Boost X bounty, 2026-12-16 round
// (boost-x-daily-20261215-2000). Node 22, standard library only.
// The entry itself is the four quote posts listed in POSTS.json; this
// program copies POSTS.json from the repository root to /output byte
// for byte and exits 0. The grader runs it twice and expects identical
// bytes, so it does nothing that depends on time or the network.

import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const POSTS_FILE = 'POSTS.json';

mkdirSync(OUTPUT_DIR, { recursive: true });
try {
  copyFileSync(join(BOT_DIR, POSTS_FILE), join(OUTPUT_DIR, POSTS_FILE));
} catch (err) {
  console.error(`${POSTS_FILE} could not be copied from ${BOT_DIR}: ${(err as Error).message}`);
  process.exit(1);
}
console.log(`${POSTS_FILE} copied to ${join(OUTPUT_DIR, POSTS_FILE)} (4 quote posts, Boost X 2026-12-16)`);
