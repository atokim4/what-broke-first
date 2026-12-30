import { describe, expect, it } from "vitest";
import {
  buildArchiveFromPublicHandles,
  classifyFailureMode,
  excerptFromFiles,
  NOT_RECORDED,
  NO_EXCERPT,
  compileArchiveFromRawRecords,
  validatePublicHandles,
} from "../src/ingest.js";

describe("ingest & public-handle compiler", () => {
  it("rejects path-traversal or SSRF handle strings", () => {
    expect(() => validatePublicHandles({ github: "../../etc/passwd" })).toThrow();
    expect(() => validatePublicHandles({ github: "user@evil.example" })).toThrow();
    expect(() =>
      validatePublicHandles({ github: "validuser", devto: "bad/handle" }),
    ).toThrow();
  });

  it("leaves out private repositories and other years, and removes emails and hidden comments", () => {
    const out = compileArchiveFromRawRecords({
      owner: {
        display_name: "Demo Engineer",
        github: "demo-eng",
        devto: "demo_eng",
      },
      commits: [
        {
          repo: "demo-eng/secret-client-repo",
          sha: "3333333cccc",
          date: "2026-10-01T12:00:00Z",
          private: true,
          message: "private repo must drop",
          html_url: "https://github.com/demo-eng/secret-client-repo/commit/3333333cccc",
        },
        {
          repo: "demo-eng/old-2025-tool",
          sha: "4444444dddd",
          date: "2025-12-31T23:59:59Z",
          message: "outside 2026 must drop",
          html_url: "https://github.com/demo-eng/old-2025-tool/commit/4444444dddd",
        },
        {
          repo: "demo-eng/pg-lock-lab",
          sha: "89abcdef0123",
          date: "2026-07-14T09:30:00Z",
          message:
            "Fixed concurrent lock race across 42 tests in 18 ms\nSigned-off-by: Demo <demo@example.com>\n<!-- template -->",
          patch_excerpt: "+ const safe = 1; <img src=x onerror=alert(1)>",
          files_changed: 3,
          additions: 48,
          html_url: "https://github.com/demo-eng/pg-lock-lab/commit/89abcdef0123",
        },
      ],
      prs: [
        {
          repo: "oss-org/http-router",
          number: 404,
          merge_commit_sha: "abcdef123456",
          merged_at: "2026-03-20T10:00:00Z",
          title: "fix: retire deprecated v1 endpoint across 12 routes",
          body: "Migrated 12 routes with 0 regressions.",
          changed_files: 4,
          html_url: "https://github.com/oss-org/http-router/pull/404",
        },
      ],
    });

    expect(out.droppedRecords).toHaveLength(2);
    expect(out.droppedRecords.map((d) => d.reason)).toEqual([
      "private_repo",
      "outside_2026",
    ]);

    expect(out.bundle.entries).toHaveLength(2);

    const lockEntry = out.bundle.entries.find((e) => e.repo === "demo-eng/pg-lock-lab")!;
    expect(lockEntry.quarter).toBe("2026-Q3");
    expect(lockEntry.failure_mode).toBe("concurrency_locks");
    expect(lockEntry.what_broke).not.toContain("demo@example.com");
    expect(lockEntry.what_broke).toContain("[removed email]");
    expect(lockEntry.what_broke).not.toContain("template");
    // Shown as text, so markup in a diff is kept as it was written
    expect(lockEntry.diff_excerpt).toContain("<img src=x onerror=alert(1)>");

    const prEntry = out.bundle.entries.find((e) => e.repo === "oss-org/http-router")!;
    expect(prEntry.quarter).toBe("2026-Q1");
    expect(prEntry.kind).toBe("oss_pr");
    expect(prEntry.failure_mode).toBe("api_sunset_trap");
  });

  it("compiles from mocked GitHub + DEV public API endpoints using state=all", async () => {
    const requestedUrls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (url.includes("/search/issues")) return json({ message: "rate limited" }, 403);
      if (url.includes("/search/commits")) {
        return json({
          items: [
            {
              sha: "a1b2c3d4e5f6",
              commit: {
                message: "Fix HNSW recall across 25 queries in 4 ms",
                author: { date: "2026-11-12T10:00:00Z" },
              },
              repository: { full_name: "alice/vector-bench", private: false },
            },
          ],
        });
      }
      if (url.includes("/repos/alice/vector-bench/commits/a1b2c3d4e5f6")) {
        return json({
          stats: { additions: 2, deletions: 1 },
          files: [
            { filename: "README.md", patch: "@@ -1 +1 @@\n-old\n+new" },
            { filename: "src/search.py", patch: "@@ -4,2 +4,3 @@\n-ef = 40\n+ef = 200" },
          ],
        });
      }
      return new Response(
        JSON.stringify([
          {
            id: 90123,
            title: "Tracing 5 tool-call spans in our local agent loop",
            body_markdown: "Found 5 repeated tool_use spans across 30 runs.",
            published_at: "2026-12-02T14:00:00Z",
            url: "https://dev.to/alice/tracing-5-tool-call-spans-1abc",
            tag_list: ["ai", "typescript"],
            reading_time_minutes: 5,
            public_reactions_count: 14,
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const compiled = await buildArchiveFromPublicHandles({
      github: "alice",
      devto: "alice_dev",
      fetchImpl: fakeFetch,
    });

    expect(requestedUrls.some((u) => u.includes("state=all"))).toBe(true);
    expect(compiled.bundle.entries).toHaveLength(2);
    expect(compiled.bundle.owner.github).toBe("alice");

    const commit = compiled.bundle.entries.find((e) => e.commit_sha)!;
    expect(commit.diff_excerpt).toContain("+ef = 200");
    expect(commit.stacks).toEqual(["Markdown", "Python"]);
    expect(commit.verified_metrics.find((m) => m.label.includes("Files"))?.value).toBe(2);
    expect(commit.hypothesis).toBe(NOT_RECORDED);

    // An article has no commit, so none is made up for it
    const article = compiled.bundle.entries.find((e) => !e.commit_sha)!;
    expect(article.repo).toBeUndefined();
    expect(article.diff_excerpt).toBe(NO_EXCERPT);

    // One failing source is reported, not swallowed
    expect(compiled.warnings.join(" ")).toContain("Merged pull requests could not be read");
  });

  it("keeps going when one record has a very short title", () => {
    const pr = (title: string, number: number) => ({
      repo: "alice/app", number, title, body: "Fixes a crash",
      merge_commit_sha: "abcdef1234567", merged_at: "2026-05-01T00:00:00Z",
      html_url: `https://github.com/alice/app/pull/${number}`,
    });
    const { bundle } = compileArchiveFromRawRecords({
      owner: { display_name: "alice", github: "alice" },
      prs: [pr("Fix", 1), pr("Fix a crash in the parser", 2)],
    });
    expect(bundle.entries.map((e) => e.title)).toContain("alice/app #1: Fix");
  });

  it("does not take routine work or built files for failures and source", () => {
    expect(classifyFailureMode("Add dependency injection container")).toBeNull();
    expect(classifyFailureMode("Add race results page")).toBeNull();
    expect(
      excerptFromFiles([
        { filename: "dist/app.min.js", patch: "@@\n+min" },
        { filename: "src/app.ts", patch: "@@\n+real" },
      ]),
    ).toContain("real");
  });
});
