import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findPages, passagesOf } from "../src/find.js";
import { ArchiveBundleSchema } from "../src/schema.js";
import { formatEmbeddingGemmaDocument, formatEmbeddingGemmaPassage } from "../src/search.js";
import { SUGGESTED_QUESTIONS } from "../src/suggested-questions.js";
import { packVector, unpackVector, unpackVectorFile, type VectorFile } from "../src/vector-file.js";

const read = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const bundle = ArchiveBundleSchema.parse(read("../src/data/sunnatulla-2026.json"));
const file = read("../public/archive-embeddings.json") as VectorFile;
const vectors = unpackVectorFile(file);

describe("stored EmbeddingGemma vectors", () => {
  it("were made from the current text of every entry and passage", () => {
    expect(Object.keys(file.entries).sort()).toEqual(bundle.entries.map((e) => e.id).sort());
    for (const entry of bundle.entries) {
      const passages = passagesOf(entry).map((p) => formatEmbeddingGemmaPassage(entry, p.text));
      const text = [formatEmbeddingGemmaDocument(entry), ...passages].join("\n");
      const stored = file.entries[entry.id]!;
      expect(stored.sha256, `${entry.id} changed: run npm run embed`).toBe(
        createHash("sha256").update(text).digest("hex"),
      );
      expect(stored.passages).toHaveLength(passages.length);
      for (const v of [vectors.entries[entry.id]!, ...vectors.passages[entry.id]!]) {
        expect(v).toHaveLength(file.dimensions);
      }
    }
  });

  it("survive packing with their direction intact", () => {
    const [a, b, c] = unpackVector(packVector([0.5, -0.25, 0]));
    expect([a, b, c]).toEqual([127, -63, 0]);
  });

  it("find a page that shares no key word with the question", () => {
    const question = "Did a chatbot lie to anyone?";
    const [top] = findPages(bundle, question, { query: vectors.questions[question]!, vectors });
    expect(top?.entry.id).toBe("whatsapp-4b-tool-guardrails");
  });

  it("cover every example on the page", () => {
    for (const q of SUGGESTED_QUESTIONS) {
      expect(vectors.questions[q]).toHaveLength(file.dimensions);
      expect(findPages(bundle, q, { query: vectors.questions[q]!, vectors }).length).toBeGreaterThan(0);
    }
  });
});
