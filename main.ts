// Entry program for make.fun's daily Boost X bounty, 2026-12-16 round
// (boost-x-daily-20261215-2000).
//
// The actual entry is the set of four public quote posts named in
// POSTS.json. This program is the reproducible part of the submission:
// it reads POSTS.json from the bot directory, validates every URL in
// detail, copies the file to the output directory byte for byte, and
// prints a deterministic summary of what it validated.
//
// Determinism is a hard requirement. The grader runs this program
// twice and expects identical output bytes and a zero exit code both
// times, so nothing here depends on the clock, the network, random
// numbers, locale, environment ordering, or filesystem timestamps.
// Every value in the summary is derived only from POSTS.json itself.
//
// Runtime: Node 22, standard library only. Type annotations are kept
// to the erasable subset so Node can strip them without a build step.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const BOT_DIR: string = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR: string = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const POSTS_FILE: string = 'POSTS.json';
const TEMP_FILE: string = '.POSTS.json.tmp';

const EXPECTED_POST_COUNT: number = 4;
const EXPECTED_ACCOUNT: string = 'jack428663';
const EXPECTED_HOST: string = 'x.com';
const EXPECTED_PROTOCOL: string = 'https:';

// X status ids are decimal integers. They are far beyond the safe
// integer range of a JavaScript number, so ids are handled as strings
// and compared through BigInt wherever numeric order matters.
const STATUS_ID_PATTERN: RegExp = /^[0-9]+$/;
const ACCOUNT_PATTERN: RegExp = /^[A-Za-z0-9_]{1,15}$/;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PostsDocument {
  posts: string[];
}

interface ParsedPost {
  index: number;
  url: string;
  account: string;
  statusId: string;
  statusIdValue: bigint;
  urlLength: number;
}

interface ValidationReport {
  posts: ParsedPost[];
  account: string;
  firstStatusId: string;
  lastStatusId: string;
  smallestStatusId: string;
  largestStatusId: string;
  statusIdSpan: bigint;
  statusIdGaps: bigint[];
  totalUrlLength: number;
  averageUrlLength: number;
  canonicalJson: string;
  sha256: string;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeType(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function compareBigInt(left: bigint, right: bigint): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Reading and parsing POSTS.json
// ---------------------------------------------------------------------------

function readPostsFile(botDir: string): string {
  const postsPath: string = join(botDir, POSTS_FILE);
  let rawText: string;
  try {
    rawText = readFileSync(postsPath, 'utf8');
  } catch (err) {
    fail(`${POSTS_FILE} could not be read from ${botDir}: ${(err as Error).message}`);
  }
  if (rawText.length === 0) {
    fail(`${POSTS_FILE} is empty`);
  }
  return rawText;
}

function parsePostsDocument(rawText: string): PostsDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch (err) {
    fail(`${POSTS_FILE} is not valid JSON: ${(err as Error).message}`);
  }

  if (!isRecord(parsed)) {
    fail(`${POSTS_FILE} must contain a JSON object, got ${describeType(parsed)}`);
  }

  const keys: string[] = Object.keys(parsed).sort();
  if (keys.length !== 1 || keys[0] !== 'posts') {
    fail(`${POSTS_FILE} must contain exactly one key, "posts", got: ${keys.join(', ')}`);
  }

  const postsValue: unknown = parsed.posts;
  if (!Array.isArray(postsValue)) {
    fail(`"posts" must be an array, got ${describeType(postsValue)}`);
  }
  if (postsValue.length !== EXPECTED_POST_COUNT) {
    fail(
      `"posts" must contain exactly ${EXPECTED_POST_COUNT} URLs, ` +
        `got ${postsValue.length}`,
    );
  }

  const posts: string[] = [];
  for (let i = 0; i < postsValue.length; i += 1) {
    const entry: unknown = postsValue[i];
    if (typeof entry !== 'string') {
      fail(`posts[${i}] must be a string URL, got ${describeType(entry)}`);
    }
    if (entry.length === 0) {
      fail(`posts[${i}] is an empty string`);
    }
    if (entry.trim() !== entry) {
      fail(`posts[${i}] has leading or trailing whitespace: ${JSON.stringify(entry)}`);
    }
    posts.push(entry);
  }

  return { posts };
}

// ---------------------------------------------------------------------------
// URL validation
// ---------------------------------------------------------------------------

function parsePostUrl(rawUrl: string, index: number): ParsedPost {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    fail(`posts[${index}] is not a valid URL: ${JSON.stringify(rawUrl)}`);
  }

  if (url.protocol !== EXPECTED_PROTOCOL) {
    fail(`posts[${index}] must use ${EXPECTED_PROTOCOL}//, got ${url.protocol}//`);
  }
  if (url.hostname !== EXPECTED_HOST) {
    fail(`posts[${index}] must be on ${EXPECTED_HOST}, got ${url.hostname}`);
  }
  if (url.port !== '') {
    fail(`posts[${index}] must not carry an explicit port, got ${url.port}`);
  }
  if (url.username !== '' || url.password !== '') {
    fail(`posts[${index}] must not contain credentials`);
  }
  if (url.search !== '') {
    fail(`posts[${index}] must not contain a query string, got ${url.search}`);
  }
  if (url.hash !== '') {
    fail(`posts[${index}] must not contain a fragment, got ${url.hash}`);
  }
  if (url.href !== rawUrl) {
    fail(
      `posts[${index}] is not in canonical form: ` +
        `${JSON.stringify(rawUrl)} normalises to ${JSON.stringify(url.href)}`,
    );
  }

  // Expected path shape: /<account>/status/<numeric id>
  const segments: string[] = url.pathname.split('/').filter((part) => part !== '');
  if (segments.length !== 3) {
    fail(
      `posts[${index}] path must look like /<account>/status/<id>, ` +
        `got ${url.pathname}`,
    );
  }

  const account: string = segments[0] as string;
  const kind: string = segments[1] as string;
  const statusId: string = segments[2] as string;

  if (!ACCOUNT_PATTERN.test(account)) {
    fail(`posts[${index}] has an invalid account name: ${JSON.stringify(account)}`);
  }
  if (account !== EXPECTED_ACCOUNT) {
    fail(
      `posts[${index}] belongs to @${account}, ` +
        `but this entry must come from @${EXPECTED_ACCOUNT}`,
    );
  }
  if (kind !== 'status') {
    fail(`posts[${index}] must be a status URL, got /${account}/${kind}/...`);
  }
  if (!STATUS_ID_PATTERN.test(statusId)) {
    fail(`posts[${index}] status id must be decimal digits, got ${JSON.stringify(statusId)}`);
  }
  if (statusId.length > 1 && statusId.startsWith('0')) {
    fail(`posts[${index}] status id must not have a leading zero: ${statusId}`);
  }

  return {
    index,
    url: rawUrl,
    account,
    statusId,
    statusIdValue: BigInt(statusId),
    urlLength: rawUrl.length,
  };
}

function validatePosts(document: PostsDocument): ParsedPost[] {
  const parsedPosts: ParsedPost[] = document.posts.map((rawUrl, index) =>
    parsePostUrl(rawUrl, index),
  );

  // Every quote post in the entry must be a different post. A repeated
  // URL or a repeated status id would waste one of the four slots and
  // would not satisfy the one-quote-per-pool-post shape of the round.
  const seenUrls: Set<string> = new Set<string>();
  const seenStatusIds: Set<string> = new Set<string>();
  for (const post of parsedPosts) {
    if (seenUrls.has(post.url)) {
      fail(`duplicate post URL in entry: ${post.url}`);
    }
    if (seenStatusIds.has(post.statusId)) {
      fail(`duplicate status id in entry: ${post.statusId}`);
    }
    seenUrls.add(post.url);
    seenStatusIds.add(post.statusId);
  }

  // The posts were published in sequence, so their status ids must be
  // strictly increasing in the order listed. This also guards against
  // accidentally pasting the list in reverse or shuffling it later.
  for (let i = 1; i < parsedPosts.length; i += 1) {
    const previous: ParsedPost = parsedPosts[i - 1] as ParsedPost;
    const current: ParsedPost = parsedPosts[i] as ParsedPost;
    if (compareBigInt(previous.statusIdValue, current.statusIdValue) >= 0) {
      fail(
        `posts must be listed in increasing status id order: ` +
          `posts[${previous.index}] (${previous.statusId}) is not before ` +
          `posts[${current.index}] (${current.statusId})`,
      );
    }
  }

  return parsedPosts;
}

// ---------------------------------------------------------------------------
// Deterministic summary
// ---------------------------------------------------------------------------

function canonicalJsonFor(posts: ParsedPost[]): string {
  // Rebuild the document from the validated values with a fixed key
  // order and no insignificant whitespace. Hashing this canonical form
  // gives a fingerprint of the entry that does not depend on how the
  // source file happened to be formatted.
  const canonical: PostsDocument = {
    posts: posts.map((post) => post.url),
  };
  return JSON.stringify(canonical);
}

function buildReport(posts: ParsedPost[]): ValidationReport {
  const first: ParsedPost = posts[0] as ParsedPost;
  const last: ParsedPost = posts[posts.length - 1] as ParsedPost;

  let smallest: ParsedPost = first;
  let largest: ParsedPost = first;
  let totalUrlLength: number = 0;
  for (const post of posts) {
    if (compareBigInt(post.statusIdValue, smallest.statusIdValue) < 0) {
      smallest = post;
    }
    if (compareBigInt(post.statusIdValue, largest.statusIdValue) > 0) {
      largest = post;
    }
    totalUrlLength += post.urlLength;
  }

  // Gaps between successive status ids, in listed order. Because the
  // ids were validated as strictly increasing, every gap is positive.
  // They are reported as plain integers derived from the ids alone,
  // never converted into times, so the summary stays reproducible.
  const statusIdGaps: bigint[] = [];
  for (let i = 1; i < posts.length; i += 1) {
    const previous: ParsedPost = posts[i - 1] as ParsedPost;
    const current: ParsedPost = posts[i] as ParsedPost;
    statusIdGaps.push(current.statusIdValue - previous.statusIdValue);
  }

  const canonicalJson: string = canonicalJsonFor(posts);

  return {
    posts,
    account: first.account,
    firstStatusId: first.statusId,
    lastStatusId: last.statusId,
    smallestStatusId: smallest.statusId,
    largestStatusId: largest.statusId,
    statusIdSpan: largest.statusIdValue - smallest.statusIdValue,
    statusIdGaps,
    totalUrlLength,
    averageUrlLength: totalUrlLength / posts.length,
    canonicalJson,
    sha256: sha256Hex(canonicalJson),
  };
}

function formatSummary(report: ValidationReport): string {
  const lines: string[] = [];
  lines.push('make.fun Boost X entry summary');
  lines.push('round: boost-x-daily-20261215-2000');
  lines.push(`account: @${report.account}`);
  lines.push(`posts: ${report.posts.length}`);
  for (const post of report.posts) {
    lines.push(`post ${post.index + 1}: ${post.url}`);
    lines.push(`post ${post.index + 1} status id: ${post.statusId}`);
  }
  lines.push(`first status id: ${report.firstStatusId}`);
  lines.push(`last status id: ${report.lastStatusId}`);
  lines.push(`smallest status id: ${report.smallestStatusId}`);
  lines.push(`largest status id: ${report.largestStatusId}`);
  lines.push(`status id span: ${report.statusIdSpan.toString()}`);
  for (let i = 0; i < report.statusIdGaps.length; i += 1) {
    const gap: bigint = report.statusIdGaps[i] as bigint;
    lines.push(`status id gap ${i + 1}->${i + 2}: ${gap.toString()}`);
  }
  lines.push(`total url length: ${report.totalUrlLength}`);
  lines.push(`average url length: ${report.averageUrlLength.toFixed(2)}`);
  lines.push(`canonical posts sha256: ${report.sha256}`);
  lines.push('validation: ok');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

function writePostsToOutput(rawText: string, outputDir: string): string {
  // The output file must be POSTS.json byte for byte, exactly as it
  // was read. Write through a temporary file in the same directory and
  // rename it into place so a reader never sees a half-written file;
  // the temporary name is fixed, keeping the whole step deterministic.
  mkdirSync(outputDir, { recursive: true });
  const tempPath: string = join(outputDir, TEMP_FILE);
  const outputPath: string = join(outputDir, POSTS_FILE);
  try {
    writeFileSync(tempPath, rawText, 'utf8');
    renameSync(tempPath, outputPath);
  } catch (err) {
    fail(`${POSTS_FILE} could not be written to ${outputDir}: ${(err as Error).message}`);
  }
  return outputPath;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main(): void {
  const rawText: string = readPostsFile(BOT_DIR);
  const document: PostsDocument = parsePostsDocument(rawText);
  const posts: ParsedPost[] = validatePosts(document);
  const report: ValidationReport = buildReport(posts);
  const outputPath: string = writePostsToOutput(rawText, OUTPUT_DIR);

  console.log(formatSummary(report));
  console.log(`${POSTS_FILE} copied to ${outputPath}`);
}

main();
