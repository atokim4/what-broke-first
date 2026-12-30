import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import rawBundle from "../src/data/sunnatulla-2026.json" with { type: "json" };
import { MAX_PAGES, findPages, passagesOf, sourceLinkOf } from "../src/find.js";
import { compileArchiveFromRawRecords } from "../src/ingest.js";
import { ArchiveBundleSchema, type ArchiveBundle } from "../src/schema.js";
import { unpackVectorFile } from "../src/vector-file.js";

const bundle = ArchiveBundleSchema.parse(rawBundle);
const vectors = unpackVectorFile(
  JSON.parse(readFileSync(new URL("../public/archive-embeddings.json", import.meta.url), "utf8")),
);

const QUESTIONS = [
  "HTTP 546", "credit hold 120 seconds", "worker killed before its catch block", "cold start blank screen",
  "why did the feed stay blank", "16 KB pages", "duplicate refresh token", "Shopify lease", "invalid_grant",
  "tenant recall", "prepared statements generic plan", "B-tree index on tenant", "SIGKILL", "lost replies",
  "offline photos", "wrong phone clock", "double slash redirect", "open redirect after sign-in", "returnTo",
  "BSON version", "npm overrides", "SRV records", "V8 heap", "memory image scripts", "overlayfs",
  "fake booking numbers", "prompt injection", "4B model", "seconds in the date", "stop_reason refusal",
  "truncated JSON", "DELETE without WHERE", "Cloudflare CPU 10 ms", "double-entry", "invoice lines", "£305,989.05",
  "crashed tab", "WillPopScope", "dark theme black text", "back gesture", "planted faults", "Playwright",
  "banned user returns 500", "WooCommerce webhook", "Dolibarr", "trashed order", "Hono sub-app types",
  "text to speech voices", "timestamps for subtitles", "temperature None", "retry for 483 seconds",
];

/** The rule this archive is named for: shown text is cut out of one field of one entry. */
function expectOnlyExactText(archive: ArchiveBundle, query: string, semantic?: Parameters<typeof findPages>[2]) {
  const pages = findPages(archive, query, semantic);
  expect(pages.length).toBeLessThanOrEqual(MAX_PAGES);
  for (const { entry, quote } of pages) {
    const stored = archive.entries.find((e) => e.id === entry.id)!;
    expect(entry).toEqual(stored);
    if (quote) {
      expect(quote.text.length).toBeGreaterThan(0);
      expect(stored[quote.field].includes(quote.text), `${query}: ${quote.text}`).toBe(true);
    }
    const link = sourceLinkOf(entry);
    expect(stored.evidence_links).toContainEqual(expect.objectContaining(link));
  }
  return pages;
}

describe("the finder only quotes", () => {
  it("cuts every passage out of its field and leaves nothing out", () => {
    const squash = (s: string) => s.replace(/\s+/g, "");
    for (const entry of bundle.entries) {
      const passages = passagesOf(entry);
      for (const p of passages) expect(entry[p.field].includes(p.text)).toBe(true);
      for (const field of ["what_broke", "fix_summary", "hypothesis", "honest_limits", "diff_excerpt"] as const) {
        const joined = passages.filter((p) => p.field === field).map((p) => p.text).join("");
        expect(squash(joined)).toBe(squash(entry[field]));
      }
    }
  });

  it(`shows exact ledger text for ${QUESTIONS.length} searches by words`, () => {
    const found = QUESTIONS.filter((q) => expectOnlyExactText(bundle, q).length > 0);
    expect(found.length).toBeGreaterThan(40);
  });

  it("shows exact ledger text for searches by meaning, whatever the query vector is", () => {
    const queries = [
      ...Object.values(vectors.questions),
      ...Object.values(vectors.entries),
      ...Object.values(vectors.passages).flat(),
    ];
    for (const query of queries) expectOnlyExactText(bundle, "something went wrong", { query, vectors });
  });

  it("shows exact text for an imported archive too", () => {
    const { bundle: imported } = compileArchiveFromRawRecords({
      owner: { display_name: "alice", github: "alice" },
      commits: [
        {
          repo: "alice/app", sha: "89abcdef0123", date: "2026-07-14T09:30:00Z",
          message: "Fix crash. <b>Retry!</b> [some-id] «quoted» \u{1F600} v1.2.3\n\nCo-authored-by: x",
          patch_excerpt: "@@ -1 +1 @@\n-a\n+b", html_url: "https://github.com/alice/app/commit/89abcdef0123",
        },
      ],
    });
    for (const q of ["crash", "retry", "alice", "\u{1F600}", "[some-id]", "(.*", "co-authored"]) {
      expectOnlyExactText(imported, q);
    }
    expect(findPages(imported, "crash")[0]?.quote?.text).toMatch(/^Fix crash\./);
  });

  it("shows nothing for empty, unreadable and unrelated searches", () => {
    for (const q of ["", "   ", "why?", "что сломалось", "best pasta recipe", "zzzqqq"]) {
      expect(findPages(bundle, q), q).toEqual([]);
    }
  });

  it("adds nothing to a short message and finds it in any script", () => {
    const commit = (message: string, sha: string) => ({
      repo: "alice/app", sha, message, date: "2026-07-14T09:30:00Z",
      html_url: `https://github.com/alice/app/commit/${sha}`,
    });
    const { bundle: imported } = compileArchiveFromRawRecords({
      owner: { display_name: "alice", github: "alice" },
      commits: [
        commit("fix typo bug", "89abcdef0123"),
        commit("fix: ошибка входа в систему после обновления", "89abcdef0124"),
        commit(`fix: crash. ${"\u{1F600}".repeat(1500)}`, "89abcdef0125"),
      ],
    });
    expect(findPages(imported, "typo")[0]?.quote?.text).toBe("fix typo bug");
    expect(findPages(imported, "ошибка входа")[0]?.quote?.text).toContain("ошибка входа");
    for (const e of imported.entries) expect(`${e.title} ${e.what_broke} `).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
