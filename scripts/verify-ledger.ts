/**
 * Checks that every `diff_excerpt` in the ledger is copied from the public source it names.
 * Usage: npx tsx scripts/verify-ledger.ts [ledger.json]
 * Fetches public GitHub content without a token. Prints one line per entry and exits 1 on any miss.
 */
import { readFileSync } from "node:fs";

interface Entry {
  id: string;
  repo: string;
  commit_sha: string;
  diff_excerpt: string;
  excerpt_source?: { kind: "commit_diff" | "file"; path: string; url: string };
}

const GAP = "...";

async function fetchText(url: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) return await res.text();
      problem = `HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) throw new Error(`${problem} for ${url}`);
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
      if (problem.startsWith("HTTP 4")) throw e;
    }
    if (attempt === 3) throw new Error(`${problem} for ${url}`);
    await new Promise((r) => setTimeout(r, attempt * 2000));
  }
}

const splitLines = (text: string) => text.split("\n").map((l) => l.replace(/\r$/, ""));

/** The hunk lines of one file in a unified diff. Hunk headers stay in, so an excerpt can't run across them. */
function diffLinesOf(diff: string, path: string): string[] {
  const all = splitLines(diff);
  const start = all.findIndex((l) => l.startsWith("diff --git ") && l.endsWith(` b/${path}`));
  if (start < 0) throw new Error(`${path} is not in the diff`);
  const next = all.findIndex((l, i) => i > start && l.startsWith("diff --git "));
  const section = all.slice(start, next < 0 ? undefined : next);
  const hunk = section.findIndex((l) => l.startsWith("@@"));
  return hunk < 0 ? [] : section.slice(hunk);
}

/** Takes `n` spaces of indentation off a line, or returns null when it has fewer. A diff prefix is kept. */
function dedent(line: string, n: number, isDiff: boolean): string | null {
  const prefix = isDiff ? line.slice(0, 1) : "";
  const body = isDiff ? line.slice(1) : line;
  if (body.trim() === "") return prefix + body.slice(n);
  return /^ */.exec(body)![0].length >= n ? prefix + body.slice(n) : null;
}

/** Every range between "..." lines has to be contiguous in the source, and the ranges in order. */
function findRanges(source: string[], ranges: string[][], n: number, isDiff: boolean): string | null {
  const lines = source.map((l) => dedent(l, n, isDiff));
  let from = 0;
  for (const range of ranges) {
    let at = from;
    while (at + range.length <= lines.length && !range.every((l, k) => lines[at + k] === l)) at++;
    if (at + range.length > lines.length) return range.find((l) => !lines.slice(from).includes(l)) ?? range[0]!;
    from = at + range.length;
  }
  return null;
}

async function check(entry: Entry): Promise<string> {
  const src = entry.excerpt_source;
  if (!src) throw new Error("no excerpt_source");
  const isDiff = src.kind === "commit_diff";
  const url = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(commit|blob)\/([0-9a-f]{40})(?:\/(.+)#L(\d+)-L(\d+))?$/.exec(src.url);
  if (!url || (url[2] === "commit") !== isDiff || !isDiff !== Boolean(url[4])) throw new Error(`not a pinned source URL: ${src.url}`);
  const [, repo, , sha, urlPath, first, last] = url;
  if (repo !== entry.repo) throw new Error(`source repo ${repo} is not ${entry.repo}`);
  if (!sha!.startsWith(entry.commit_sha)) throw new Error(`source commit ${sha} is not ${entry.commit_sha}`);
  if (!isDiff && urlPath !== src.path) throw new Error(`URL path ${urlPath} is not ${src.path}`);

  const ranges: string[][] = [[]];
  for (const l of entry.diff_excerpt.split("\n")) l === GAP ? ranges.push([]) : ranges.at(-1)!.push(l);
  if (ranges.some((r) => r.length === 0)) throw new Error("empty range in the excerpt");
  const count = ranges.flat().length;

  const source = isDiff
    ? diffLinesOf(await fetchText(`https://github.com/${repo}/commit/${sha}.diff`), src.path)
    : splitLines(await fetchText(`https://raw.githubusercontent.com/${repo}/${sha}/${src.path}`)).slice(Number(first) - 1, Number(last));

  let miss: string | null = null;
  for (let n = 0; n <= 40; n++) {
    const missed = findRanges(source, ranges, n, isDiff);
    if (missed === null) return `${count} lines in ${src.path} @ ${sha!.slice(0, 10)}`;
    miss ??= missed;
    // Report the miss at the indentation where most lines fit.
    if (ranges.flat().some((l) => source.some((s) => dedent(s, n, isDiff) === l && l.trim().length > 3))) miss = missed;
  }
  throw new Error(`line not found in ${src.path}: ${miss}`);
}

const file = process.argv[2] ?? new URL("../src/data/sunnatulla-2026.json", import.meta.url);
const { entries } = JSON.parse(readFileSync(file, "utf8")) as { entries: Entry[] };
let good = 0;
for (const entry of entries) {
  try {
    console.log(`ok    ${entry.id}: ${await check(entry)}`);
    good++;
  } catch (e) {
    console.log(`MISS  ${entry.id}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
console.log(`${good}/${entries.length} excerpts verified`);
process.exitCode = good === entries.length && good > 0 ? 0 : 1;
