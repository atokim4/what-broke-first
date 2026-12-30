import {
  ArchiveBundle,
  ArchiveEntry,
  EntryKind,
  FAILURE_MODE_LABELS,
  FailureMode,
  QuarterId,
} from "./schema.js";
import { stripInvisible } from "./privacy-guard.js";

export const EMBEDDING_GEMMA_MODEL_ID =
  "onnx-community/embeddinggemma-300m-ONNX" as const;

const STOP_WORDS = new Set([
  "a",
  "about",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "had",
  "has",
  "have",
  "in",
  "into",
  "is",
  "it",
  "its",
  "of",
  "on",
  "or",
  "that",
  "the",
  "their",
  "then",
  "this",
  "to",
  "was",
  "were",
  "with",
  // Question words carry no topic; without them a stray "how" outranks a real match
  "but",
  "can",
  "did",
  "do",
  "does",
  "every",
  "how",
  "no",
  "not",
  "should",
  "someone",
  "than",
  "they",
  "we",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "why",
  "you",
  "any",
  "i",
  "if",
  "me",
  "my",
  "per",
  "so",
  "something",
  "too",
  "your",
]);

/** An entry below both floors counts as unrelated, so an off-topic question finds nothing. */
const MIN_VECTOR_SIMILARITY = 0.38;
/** Share of the best word score a query could reach. */
const MIN_LEXICAL_SHARE = 0.35;
/** Without vectors, words are the only signal, so a weaker match still counts. */
const MIN_LEXICAL_SHARE_ALONE = 0.15;
const LEXICAL_WEIGHT = 0.8;

export function formatEmbeddingGemmaQuery(query: string): string {
  const clean = stripInvisible(query).trim();
  return `task: search result | query: ${clean || "none"}`;
}

export function formatEmbeddingGemmaDocument(entry: ArchiveEntry): string {
  const title = stripInvisible(entry.title).trim() || "none";
  const body = [
    `failure_mode: ${FAILURE_MODE_LABELS[entry.failure_mode]} (${entry.failure_mode})`,
    ...(entry.repo ? [`repo: ${entry.repo} @ ${entry.commit_sha ?? ""}`] : []),
    `stacks: ${entry.stacks.join(", ")}`,
    `expected: ${entry.hypothesis}`,
    `what_broke: ${entry.what_broke}`,
    `fix: ${entry.fix_summary}`,
    `metrics: ${entry.verified_metrics.map((m) => `${m.label}: ${m.raw_token} (${m.unit})`).join("; ")}`,
  ].join(" | ");
  return `title: ${title} | text: ${stripInvisible(body)}`;
}

/** Prompt for one passage, so the quoted sentence can be chosen by meaning too. */
export function formatEmbeddingGemmaPassage(entry: ArchiveEntry, passage: string): string {
  return `title: ${stripInvisible(entry.title).trim() || "none"} | text: ${stripInvisible(passage)}`;
}

export function stemToken(token: string): string {
  if (token.length <= 3 || /^\d/.test(token)) return token;
  if (token.endsWith("ies") && token.length > 4) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.endsWith("ing") && token.length > 5) {
    const base = token.slice(0, -3);
    return base.length > 3 && base[base.length - 1] === base[base.length - 2]
      ? base.slice(0, -1)
      : base;
  }
  if (token.endsWith("ed") && token.length > 4) {
    const base = token.slice(0, -2);
    return base.length > 3 && base[base.length - 1] === base[base.length - 2]
      ? base.slice(0, -1)
      : base;
  }
  if (token.endsWith("es") && token.length > 4 && /(?:sh|ch|x|s|z)es$/.test(token)) {
    return token.slice(0, -2);
  }
  if (token.endsWith("s") && !token.endsWith("ss") && token.length > 3) {
    return token.slice(0, -1);
  }
  return token;
}

export function tokenizeForBm25(text: string): string[] {
  const clean = stripInvisible(text).toLowerCase();
  const rawMatches = clean.match(/[\p{L}\p{M}\p{N}]+(?:[-_][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
  const tokens: string[] = [];
  for (const raw of rawMatches) {
    if (!STOP_WORDS.has(raw)) {
      tokens.push(stemToken(raw));
    }
    if (raw.includes("-") || raw.includes("_")) {
      for (const part of raw.split(/[-_]+/)) {
        if (part.length >= 2 && !STOP_WORDS.has(part)) {
          tokens.push(stemToken(part));
        }
      }
    }
  }
  return tokens;
}

export function cosineSimilarity(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i]!;
    const vb = b[i]!;
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-12 || !Number.isFinite(denom)) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

export interface SearchFacets {
  quarter?: QuarterId;
  month?: string;
  stack?: string;
  failure_mode?: FailureMode;
  kind?: EntryKind;
  repo?: string;
}

export interface SearchOptions {
  query?: string;
  /** Similarity by meaning per entry id. Without it, only words count. */
  vectorScores?: ReadonlyMap<string, number>;
  facets?: SearchFacets;
  limit?: number;
}

export interface SearchHit {
  entry: ArchiveEntry;
  score: number;
  bm25Score: number;
  vectorScore: number;
  matchedTerms: string[];
}

interface IndexedField {
  weight: number;
  tokens: string[];
  tf: Map<string, number>;
}

interface IndexedDoc {
  entry: ArchiveEntry;
  fields: IndexedField[];
}

const FIELD_WEIGHTS = {
  id: 2.8,
  title: 3.2,
  repoAndStacks: 2.5,
  whatBroke: 2.6,
  fixSummary: 2.0,
  hypothesis: 1.5,
  metricsAndDiff: 1.8,
} as const;

function buildField(text: string, weight: number): IndexedField {
  const tokens = tokenizeForBm25(text);
  const tf = new Map<string, number>();
  for (const t of tokens) {
    tf.set(t, (tf.get(t) ?? 0) + 1);
  }
  return { weight, tokens, tf };
}

function matchesFacets(entry: ArchiveEntry, facets?: SearchFacets): boolean {
  if (!facets) return true;
  if (facets.quarter && entry.quarter !== facets.quarter) return false;
  if (facets.month && entry.month !== facets.month) return false;
  if (facets.failure_mode && entry.failure_mode !== facets.failure_mode) {
    return false;
  }
  if (facets.kind && entry.kind !== facets.kind) return false;
  if (
    facets.repo &&
    entry.repo?.toLowerCase() !== facets.repo.trim().toLowerCase()
  ) {
    return false;
  }
  if (facets.stack) {
    const target = facets.stack.trim().toLowerCase();
    const ok = entry.stacks.some((s) => s.toLowerCase().includes(target));
    if (!ok) return false;
  }
  return true;
}

export function searchArchive(
  bundle: ArchiveBundle,
  options: SearchOptions = {},
): SearchHit[] {
  const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 10)));
  const candidates = bundle.entries.filter((e) =>
    matchesFacets(e, options.facets),
  );
  if (candidates.length === 0) return [];

  const queryText = (options.query ?? "").trim();
  const queryTerms = Array.from(new Set(tokenizeForBm25(queryText)));
  const useVectors = options.vectorScores !== undefined;

  // A question with no searchable word is not a request to browse everything
  if (queryText && queryTerms.length === 0 && !useVectors) return [];

  // Pure facet browse when neither query text nor query vector is supplied
  if (queryTerms.length === 0 && !useVectors) {
    return [...candidates]
      .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map((entry) => ({
        entry,
        score: 1,
        bm25Score: 0,
        vectorScore: 0,
        matchedTerms: [],
      }));
  }

  const docs: IndexedDoc[] = candidates.map((entry) => ({
    entry,
    fields: [
      buildField(entry.id, FIELD_WEIGHTS.id),
      buildField(entry.title, FIELD_WEIGHTS.title),
      buildField(
        `${entry.repo ?? ""} ${entry.commit_sha ?? ""} ${entry.stacks.join(" ")} ${entry.failure_mode}`,
        FIELD_WEIGHTS.repoAndStacks,
      ),
      buildField(entry.what_broke, FIELD_WEIGHTS.whatBroke),
      buildField(entry.fix_summary, FIELD_WEIGHTS.fixSummary),
      buildField(entry.hypothesis, FIELD_WEIGHTS.hypothesis),
      buildField(
        `${entry.verified_metrics.map((m) => `${m.label} ${m.raw_token} ${m.unit}`).join(" ")} ${entry.diff_excerpt}`,
        FIELD_WEIGHTS.metricsAndDiff,
      ),
    ],
  }));

  const fieldCount = docs[0]!.fields.length;
  const avgFieldLens: number[] = [];
  for (let f = 0; f < fieldCount; f++) {
    const sum = docs.reduce((acc, d) => acc + d.fields[f]!.tokens.length, 0);
    avgFieldLens.push(Math.max(1, sum / docs.length));
  }

  const docFreq = new Map<string, number>();
  for (const term of queryTerms) {
    let df = 0;
    for (const d of docs) {
      if (d.fields.some((fld) => fld.tf.has(term))) df++;
    }
    docFreq.set(term, df);
  }

  const k1 = 1.2;
  const b = 0.75;
  const N = docs.length;

  const rawHits = docs.map((doc) => {
    let bm25Score = 0;
    const matchedTerms: string[] = [];

    for (const term of queryTerms) {
      const df = docFreq.get(term) ?? 0;
      if (df === 0) continue;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      let pseudoTf = 0;
      for (let f = 0; f < fieldCount; f++) {
        const fld = doc.fields[f]!;
        const tf = fld.tf.get(term) ?? 0;
        if (tf === 0) continue;
        const normLen =
          1 - b + b * (fld.tokens.length / (avgFieldLens[f] ?? 1));
        pseudoTf += (fld.weight * tf) / Math.max(0.25, normLen);
      }
      if (pseudoTf > 0) {
        matchedTerms.push(term);
        bm25Score += (idf * (pseudoTf * (k1 + 1))) / (pseudoTf + k1);
      }
    }

    const vectorScore = options.vectorScores?.get(doc.entry.id) ?? 0;

    return {
      entry: doc.entry,
      bm25Score,
      vectorScore,
      matchedTerms,
    };
  });

  // The lexical score is read against the most this query could ever score, not against the best
  // hit, so one shared word in a long question stays a weak signal next to the vectors.
  const unseenIdf = Math.log(1 + (N + 0.5) / 0.5);
  const bestPossibleBm25 = queryTerms.reduce((sum, term) => {
    const df = docFreq.get(term) ?? 0;
    const idf = df === 0 ? unseenIdf : Math.log(1 + (N - df + 0.5) / (df + 0.5));
    return sum + idf * (k1 + 1);
  }, 0);

  const vectorScores = rawHits.map((h) => h.vectorScore);
  const minVec = Math.min(...vectorScores);
  const vecRange = Math.max(...vectorScores) - minVec || 1;

  const scored: SearchHit[] = [];
  for (const h of rawHits) {
    const lexical = bestPossibleBm25 > 0 ? h.bm25Score / bestPossibleBm25 : 0;
    const related =
      lexical >= (useVectors ? MIN_LEXICAL_SHARE : MIN_LEXICAL_SHARE_ALONE) ||
      (useVectors && h.vectorScore >= MIN_VECTOR_SIMILARITY);
    if (!related) continue;

    const vector = useVectors ? (h.vectorScore - minVec) / vecRange : 0;
    scored.push({
      entry: h.entry,
      score: Number((vector + LEXICAL_WEIGHT * lexical).toFixed(6)),
      bm25Score: Number(h.bm25Score.toFixed(6)),
      vectorScore: Number(h.vectorScore.toFixed(6)),
      matchedTerms: h.matchedTerms,
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.entry.date.localeCompare(a.entry.date) ||
      a.entry.id.localeCompare(b.entry.id),
  );

  return scored.slice(0, limit);
}
