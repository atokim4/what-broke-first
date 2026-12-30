/**
 * Embeds every ledger entry, every passage the search may quote, and the suggested questions with EmbeddingGemma (4-bit weights, on the CPU)
 * and writes public/archive-embeddings.json. The page uses the same model and the same weights,
 * so a query embedded in the browser lands in the same vector space.
 *
 * Entries whose text has not changed keep their stored vectors.
 *
 *   npx tsx scripts/embed-archive.ts [--cache <folder>]
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  EMBEDDING_MODEL_REVISION,
  loadEmbedder,
} from "../src/embedder.js";
import { passagesOf } from "../src/find.js";
import { ArchiveBundleSchema } from "../src/schema.js";
import {
  EMBEDDING_GEMMA_MODEL_ID,
  formatEmbeddingGemmaDocument,
  formatEmbeddingGemmaPassage,
  formatEmbeddingGemmaQuery,
} from "../src/search.js";
import { SUGGESTED_QUESTIONS } from "../src/suggested-questions.js";
import { packVector, type VectorFile } from "../src/vector-file.js";

const cacheFlag = process.argv.indexOf("--cache");
const cacheDir = cacheFlag > 0 ? process.argv[cacheFlag + 1] : undefined;

const ledgerUrl = new URL("../src/data/sunnatulla-2026.json", import.meta.url);
const outUrl = new URL("../public/archive-embeddings.json", import.meta.url);
const bundle = ArchiveBundleSchema.parse(JSON.parse(readFileSync(ledgerUrl, "utf8")));

const embed = await loadEmbedder({ device: "cpu", cacheDir });

const stored: Partial<VectorFile> = existsSync(outUrl) ? JSON.parse(readFileSync(outUrl, "utf8")) : {};
const reusable = stored.revision === EMBEDDING_MODEL_REVISION ? stored : {};

const entries: VectorFile["entries"] = {};
for (const entry of bundle.entries) {
  const text = formatEmbeddingGemmaDocument(entry);
  const quotable = passagesOf(entry).map((p) => formatEmbeddingGemmaPassage(entry, p.text));
  const sha256 = createHash("sha256").update([text, ...quotable].join("\n")).digest("hex");
  const kept = reusable.entries?.[entry.id];
  if (kept?.sha256 === sha256) {
    entries[entry.id] = kept;
    continue;
  }
  const passages: string[] = [];
  for (const prompt of quotable) passages.push(packVector(await embed(prompt)));
  entries[entry.id] = {
    sha256,
    vector: packVector(await embed(text)),
    passages,
  };
}

const questions: VectorFile["questions"] = {};
for (const q of SUGGESTED_QUESTIONS) {
  questions[q] = reusable.questions?.[q] ?? packVector(await embed(formatEmbeddingGemmaQuery(q)));
}

const file: VectorFile = {
  model: EMBEDDING_GEMMA_MODEL_ID,
  revision: EMBEDDING_MODEL_REVISION,
  dimensions: atob(Object.values(entries)[0]!.vector).length,
  entries,
  questions,
};
writeFileSync(outUrl, `${JSON.stringify(file)}\n`);
console.log(`Embedded ${bundle.entries.length} entries and ${SUGGESTED_QUESTIONS.length} questions.`);
