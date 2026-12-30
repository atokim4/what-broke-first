import { NO_EXCERPT, NOT_RECORDED } from "./ingest.js";
import type { ArchiveBundle, ArchiveEntry } from "./schema.js";
import { cosineSimilarity, searchArchive, tokenizeForBm25 } from "./search.js";

const QUOTED_FIELDS = [
  "what_broke",
  "fix_summary",
  "hypothesis",
  "honest_limits",
  "diff_excerpt",
] as const;

export type QuotedField = (typeof QUOTED_FIELDS)[number];

/** A piece of one entry. `text` is always cut out of the field, never put together. */
export interface Passage {
  field: QuotedField;
  text: string;
}

export interface ArchiveVectors {
  entries: Record<string, ArrayLike<number>>;
  /** In the order of `passagesOf`. */
  passages: Record<string, ReadonlyArray<ArrayLike<number>>>;
}

export interface FoundPage {
  entry: ArchiveEntry;
  /** Null when only the title, repository or stack matched. */
  quote: Passage | null;
}

export const MAX_PAGES = 3;
const SENTENCE_END = /[.!?](?=\s+[\p{Lu}0-9`'"/(@£])/gu;

/** Too short to say anything by itself, like "Two problems showed up." */
const MIN_PASSAGE_CHARS = 60;

/** Cuts a text at sentence ends. A short sentence stays with the next one, or the last with the one before. */
function sentencesOf(text: string): string[] {
  const cuts: number[] = [];
  for (const m of text.matchAll(SENTENCE_END)) {
    if (m.index + 1 - (cuts.at(-1) ?? 0) >= MIN_PASSAGE_CHARS) cuts.push(m.index + 1);
  }
  if (text.length - (cuts.at(-1) ?? 0) < MIN_PASSAGE_CHARS) cuts.pop();
  return [...cuts, text.length].map((end, i) => text.slice(cuts[i - 1] ?? 0, end).trim()).filter(Boolean);
}

/** Everything the search is allowed to show from an entry: its sentences, and its excerpt as a whole. */
export function passagesOf(entry: ArchiveEntry): Passage[] {
  return QUOTED_FIELDS.flatMap((field) => {
    const text = entry[field];
    if (text === NOT_RECORDED || text === NO_EXCERPT) return [];
    const parts = field === "diff_excerpt" ? [text] : sentencesOf(text);
    return parts.map((part) => ({ field, text: part }));
  });
}

/** Finds up to three pages and quotes the passage of each that fits the query best. */
export function findPages(
  bundle: ArchiveBundle,
  query: string,
  semantic?: { query: ArrayLike<number>; vectors: ArchiveVectors },
): FoundPage[] {
  if (!query.trim()) return [];
  const closeness = (entry: ArchiveEntry) =>
    (semantic?.vectors.passages[entry.id] ?? []).map((v) => cosineSimilarity(semantic!.query, v));
  const hits = searchArchive(bundle, {
    query,
    limit: MAX_PAGES,
    // A page is as close as its closest passage, so one relevant sentence is not averaged away
    ...(semantic
      ? { vectorScores: new Map(bundle.entries.map((e) => [e.id, Math.max(0, ...closeness(e))])) }
      : {}),
  });
  if (hits.length === 0) return [];

  const terms = [...new Set(tokenizeForBm25(query))];
  const all = bundle.entries.flatMap((e) => passagesOf(e).map((p) => new Set(tokenizeForBm25(p.text))));
  const weights = new Map(
    terms.map((t) => [t, Math.log(1 + all.length / (1 + all.filter((p) => p.has(t)).length))]),
  );
  const total = [...weights.values()].reduce((a, b) => a + b, 0) || 1;

  return hits.map(({ entry }) => {
    let best: Passage | null = null;
    let bestScore = 0;
    const close = closeness(entry);
    passagesOf(entry).forEach((passage, i) => {
      const words = new Set(tokenizeForBm25(passage.text));
      const shared = terms.reduce((sum, t) => sum + (words.has(t) ? weights.get(t)! : 0), 0);
      const score = shared / total + Math.max(0, close[i] ?? 0);
      if (score > bestScore) {
        best = passage;
        bestScore = score;
      }
    });
    return { entry, quote: best };
  });
}

/** The commit a page rests on. Imported articles have none, so their own link stands in. */
export function sourceLinkOf(entry: ArchiveEntry): { url: string; title: string } {
  const link =
    entry.evidence_links.find((l) => l.kind === "github_commit") ??
    entry.evidence_links.find((l) => l.kind === "github_pr") ??
    entry.evidence_links[0]!;
  return { url: link.url, title: link.title };
}
