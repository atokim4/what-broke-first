import { describe, expect, it } from "vitest";
import rawBundle from "../src/data/sunnatulla-2026.json" with { type: "json" };
import { findPrivateData } from "../src/privacy-guard.js";
import { ArchiveBundleSchema, FAILURE_MODES } from "../src/schema.js";

const EXPLICIT_REPO_ALLOWLIST: Readonly<Record<string, string>> = {
  "atokim4/find-the-quote": "838a1d7015",
  "atokim4/expo-49-to-58-takeover": "ef87ef3bae",
  "atokim4/order-bridge": "c7e1b76d7e",
  "atokim4/refusal-replay": "733cfdb9c5",
  "atokim4/offcut-market": "1dbdc1823c",
  "atokim4/counted-sales": "36f8647cce",
  "atokim4/flutter-app-update-proof": "08eedb8766",
  "atokim4/kutt-playwright-suite": "a3b54536c9",
  "atokim4/field-route": "182447a4a3",
  "sajanv88/next-identity-server": "b8ba2ed4a1",
  "atokim4/whatsapp-ai-receptionist": "654879b32c",
  "atokim4/volatility-nodejs": "0a26e136f4",
  "atokim4/mongo-srv-exit": "e12bf7733f",
  "atokim4/speech-bridge": "6d0c1bb731",
  "honojs/middleware": "7804f3515d",
  "atokim4/shutdown-fixer": "586bfedc09",
  "atokim4/shopify-token-codemod": "12cb511e2a",
  "atokim4/pgvector-tenant-recall": "fd52b3f048",
};

const EXPLICIT_DEVTO_ALLOWLIST = new Set([
  "https://dev.to/sunnatulla_dev/my-supabase-edge-function-passed-85-local-tests-and-hit-the-2-second-cpu-limit-on-its-first-live-run-3o36",
  "https://dev.to/sunnatulla_dev/claude-56-can-tell-you-your-json-is-broken-i-read-66-projects-to-see-whos-listening-2fbj",
  "https://dev.to/sunnatulla_dev/my-whatsapp-bot-passed-84-unit-tests-then-booked-0-of-12-on-a-small-model-2782",
  "https://dev.to/sunnatulla_dev/9-bugs-in-my-coding-agent-that-only-showed-up-when-i-traced-it-on-a-4b-model-4c0m",
  "https://dev.to/sunnatulla_dev/i-read-160-open-source-shopify-apps-before-the-expiring-token-deadline-the-flag-is-fine-the-cron-98g",
  "https://dev.to/sunnatulla_dev/your-rag-app-forgets-small-customers-i-measured-filtered-pgvector-search-in-12-framework-stores-3h5g",
]);

describe("sunnatulla-2026.json sources, limits and private data", () => {
  const bundle = ArchiveBundleSchema.parse(rawBundle);

  it("validates against ArchiveBundleSchema and holds 14-18 curated entries across all 5 failure modes", () => {
    expect(ArchiveBundleSchema.safeParse(rawBundle).success).toBe(true);
    expect(bundle.entries.length).toBeGreaterThanOrEqual(14);
    expect(bundle.entries.length).toBeLessThanOrEqual(18);
    expect(bundle.owner.github).toBe("atokim4");
    expect(bundle.owner.devto).toBe("sunnatulla_dev");

    const coveredModes = new Set(bundle.entries.map((e) => e.failure_mode));
    for (const mode of FAILURE_MODES) {
      expect(coveredModes.has(mode)).toBe(true);
    }
  });

  it("restricts every entry strictly to the verified public repo + commit SHA allowlist and allowed URLs", () => {
    for (const entry of bundle.entries) {
      const expectedSha = EXPLICIT_REPO_ALLOWLIST[entry.repo ?? ""];
      expect(expectedSha, `Unexpected repo ${entry.repo}`).toBeDefined();
      expect(entry.commit_sha).toBe(expectedSha);

      for (const link of entry.evidence_links) {
        expect(link.url.startsWith("https://")).toBe(true);
        if (link.kind === "devto_article") {
          expect(EXPLICIT_DEVTO_ALLOWLIST.has(link.url)).toBe(true);
        }
        if (link.kind === "github_commit") {
          expect(link.url).toContain(entry.commit_sha);
        }
      }
    }
  });

  it("enforces raw factual nuances (per-worker Supabase CPU limit, single-kill retry scope, simulated payments, NuGet limit)", () => {
    const supa = bundle.entries.find((e) => e.id === "supabase-edge-cpu-546")!;
    expect(supa).toBeDefined();
    expect(supa.what_broke).toMatch(/per worker/i);
    expect(supa.what_broke).toMatch(/50%/);
    expect(supa.honest_limits).toMatch(/1 killed call/i);
    expect(supa.honest_limits).toMatch(/not retested after the fix/i);

    const offcut = bundle.entries.find((e) => e.id === "offcut-market-postgrest-where")!;
    expect(offcut).toBeDefined();
    expect(offcut.honest_limits).toMatch(/simulated/i);
    expect(offcut.evidence_links.some((l) => l.url === "https://offcut-market.pages.dev")).toBe(true);

    const ghsa = bundle.entries.find((e) => e.id === "ghsa-nextidp-dot-segment-redirect")!;
    expect(ghsa).toBeDefined();
    expect(ghsa.honest_limits).toMatch(/NuGet 0\.2\.1.*not re-tested/i);

    const claude = bundle.entries.find((e) => e.id === "claude-56-refusal-replay")!;
    expect(claude).toBeDefined();
    expect(claude.what_broke).toContain("144");
    expect(claude.what_broke).toContain("60.5%");
    expect(claude.what_broke).toContain("66");
    // One file per repo was labelled, so 144 counts files, not projects or call sites.
    expect(claude.verified_metrics.find((m) => m.value === 144)?.unit).toBe("files");
  });

  it("names a pinned public source for every code excerpt", () => {
    for (const entry of bundle.entries) {
      const src = entry.excerpt_source;
      expect(src, `${entry.id} has no excerpt_source`).toBeDefined();
      const kind = src!.kind === "file" ? "blob" : "commit";
      const m = new RegExp(`^https://github\\.com/${entry.repo}/${kind}/([0-9a-f]{40})(?:/(.+)#L\\d+-L\\d+)?$`).exec(src!.url);
      expect(m, `${entry.id}: ${src!.url}`).not.toBeNull();
      expect(m![1]!.startsWith(entry.commit_sha!)).toBe(true);
      if (kind === "blob") expect(m![2]).toBe(src!.path);

      const lines = entry.diff_excerpt.split("\n").filter((l) => l !== "...");
      expect(lines.length).toBeGreaterThanOrEqual(3);
      expect(lines.length).toBeLessThanOrEqual(12);
    }
  });

  it("holds no key, email, phone number or home folder", () => {
    expect(findPrivateData(JSON.stringify(rawBundle))).toEqual([]);
  });
});
