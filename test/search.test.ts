import { describe, expect, it } from "vitest";
import rawBundle from "../src/data/sunnatulla-2026.json" with { type: "json" };
import { ArchiveBundleSchema } from "../src/schema.js";
import {
  cosineSimilarity,
  formatEmbeddingGemmaDocument,
  formatEmbeddingGemmaQuery,
  searchArchive,
} from "../src/search.js";

describe("search: words, vectors and filters", () => {
  const bundle = ArchiveBundleSchema.parse(rawBundle);

  it("formats EmbeddingGemma asymmetric query and document prompts per Google AI spec", () => {
    expect(formatEmbeddingGemmaQuery("Why did Worker CPU hit 546?")).toBe(
      "task: search result | query: Why did Worker CPU hit 546?",
    );
    const doc = formatEmbeddingGemmaDocument(bundle.entries[0]!);
    expect(doc.startsWith("title: ")).toBe(true);
    expect(doc).toContain(" | text: ");
  });

  it("handles degenerate cosine similarity inputs without NaN", () => {
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([1, 0], [1])).toBe(0);
    expect(cosineSimilarity([0, 0, 0], [1, 2, 3])).toBe(0);
    expect(cosineSimilarity([Number.NaN, 1], [1, 1])).toBe(0);
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 6);
  });

  it("retrieves exact technical incidents via BM25F and applies facet filters", () => {
    const supaHits = searchArchive(bundle, {
      query: "HTTP 546 CPU limit credit hold 120 seconds",
      limit: 3,
    });
    expect(supaHits[0]?.entry.id).toBe("supabase-edge-cpu-546");

    const secOnly = searchArchive(bundle, {
      facets: { failure_mode: "security_disclosure" },
      limit: 20,
    });
    expect(secOnly.length).toBeGreaterThanOrEqual(3);
    expect(secOnly.every((h) => h.entry.failure_mode === "security_disclosure")).toBe(true);

    const novOnly = searchArchive(bundle, {
      facets: { month: "2026-11" },
    });
    expect(novOnly).toHaveLength(1);
    expect(novOnly[0]?.entry.id).toBe("pgvector-small-tenant-recall");
  });

  it("does not browse everything for a query it cannot read", () => {
    expect(searchArchive(bundle, { query: "why?" })).toEqual([]);
    expect(searchArchive(bundle, { query: "что сломалось" })).toEqual([]);
    expect(searchArchive(bundle, { limit: 200 })).toHaveLength(18);
  });
});
