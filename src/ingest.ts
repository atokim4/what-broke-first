import {
  ArchiveBundle,
  ArchiveBundleSchema,
  ArchiveEntry,
  ArchiveEntrySchema,
  EvidenceLink,
  FailureMode,
  VerifiedMetric,
  isValidCalendarDate,
  quarterFromIsoDate,
} from "./schema.js";
import { redactPrivateData } from "./privacy-guard.js";

const GITHUB_HANDLE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const DEVTO_HANDLE_RE = /^[A-Za-z0-9_]{1,40}$/;

/** Imported records say so plainly when the public data has no answer. Nothing is filled in for the author. */
export const NOT_RECORDED =
  "Not recorded. Public metadata does not say what the author expected.";
export const NO_EXCERPT = "No code excerpt was available for this record.";
export const UNKNOWN_STACK = "Unspecified";

/** Shortens a text without leaving half an emoji at the end. */
const clip = (text: string, max: number): string =>
  text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

/** Titles need a few characters to stand alone in a list, so short ones carry their source. */
function entryTitle(text: string, source: string): string {
  const title = text.trim();
  return clip(title.length >= 8 ? title : `${source}: ${title || "untitled"}`, 210);
}

function filesPhrase(count: number | undefined): string {
  if (typeof count !== "number") return "";
  return count === 1 ? ", changing 1 file" : `, changing ${count} files`;
}

const ALLOWED_PUBLIC_HOSTS = new Set(["api.github.com", "dev.to"]);

export interface RawGithubCommitRecord {
  repo: string;
  sha: string;
  date: string;
  message: string;
  html_url: string;
  private?: boolean;
  stacks?: string[];
  additions?: number;
  deletions?: number;
  files_changed?: number;
  patch_excerpt?: string;
}

export interface RawGithubPrRecord {
  repo: string;
  number: number;
  merge_commit_sha: string;
  merged_at: string;
  title: string;
  body?: string;
  html_url: string;
  private?: boolean;
  stacks?: string[];
  additions?: number;
  deletions?: number;
  changed_files?: number;
  patch_excerpt?: string;
}

export interface RawDevtoArticleRecord {
  id: number;
  title: string;
  description?: string;
  body_markdown?: string;
  published_at: string;
  url: string;
  tag_list?: string[] | string;
  reading_time_minutes?: number;
  public_reactions_count?: number;
  comments_count?: number;
  associated_repo?: string;
  associated_sha?: string;
}

export interface DroppedIngestRecord {
  source: "commit" | "pr" | "article";
  identifier: string;
  reason:
    | "private_repo"
    | "outside_2026"
    | "invalid_sha_or_url"
    | "no_failure_signal"
    | "invalid_record";
}

export interface CompileArchiveInput {
  owner: {
    display_name: string;
    github: string;
    devto?: string;
  };
  commits?: RawGithubCommitRecord[];
  prs?: RawGithubPrRecord[];
  articles?: RawDevtoArticleRecord[];
  generatedAt?: string;
  maxEntries?: number;
}

export interface CompileArchiveOutput {
  bundle: ArchiveBundle;
  droppedRecords: DroppedIngestRecord[];
  warnings: string[];
}

export function validatePublicHandles(handles: {
  github: string;
  devto?: string;
}): { github: string; devto?: string } {
  const gh = handles.github.trim();
  if (!GITHUB_HANDLE_RE.test(gh)) {
    throw new Error(`Invalid GitHub handle: '${handles.github}'`);
  }
  let dt: string | undefined;
  if (handles.devto !== undefined && handles.devto.trim() !== "") {
    dt = handles.devto.trim();
    if (!DEVTO_HANDLE_RE.test(dt)) {
      throw new Error(`Invalid DEV handle: '${handles.devto}'`);
    }
  }
  return { github: gh, ...(dt ? { devto: dt } : {}) };
}

const FIX_WORDS =
  /\b(?:fix(?:e[sd])?|bugs?|deadlock|lock|leak|crash(?:e[sd])?|security|cve|regression|broken?|fail(?:s|ed|ure)?|timeouts?|hangs?|wrong|errors?|limits?|die[sd]?|kill(?:s|ed)?|freez(?:e|es|ing)|frozen?|revert|prevent)\b/i;

/** A guess from wording. Null when the text describes no failure, so routine work stays out of the archive. */
export function classifyFailureMode(text: string): FailureMode | null {
  const lower = text.toLowerCase();
  if (
    /\b(?:ghsa-[0-9a-z-]{14}|cve-\d{4}-\d+|xss|open\s+redirects?|(?:sql|code|prompt|command|html)\s+injections?|forensics?|advisor(?:y|ies)|vulnerabilit(?:y|ies)|memory\s+dumps?)\b/.test(
      lower,
    )
  ) {
    return "security_disclosure";
  }
  if (
    /\b(?:gen_ai|spans?|otel|opentelemetry|agent\s+loops?|tool_use|tool\s+calls?|hallucinat[a-z]*|[347]b\s+models?|planted\s+faults?)\b/.test(
      lower,
    )
  ) {
    return "agent_trace_bug";
  }
  if (
    /\b(?:locks?|locking|race\s+conditions?|data\s+races?|racing|concurren[a-z]*|idempoten[a-z]*|repeatable\s+read|serializable|mutex(?:es)?|leases?|offline\s+sync|sigkills?|duplicate\s+orders?)\b/.test(
      lower,
    )
  ) {
    return "concurrency_locks";
  }
  if (
    /\b(?:sunsets?|retir[a-z]*|deprecat[a-z]*|shutdowns?|codemods?|upgrad[a-z]*|migrat[a-z]*|schema_enforcement_failed|api\s+36|heroku-24|honobase)\b/.test(
      lower,
    )
  ) {
    return "api_sunset_trap";
  }
  if (FIX_WORDS.test(lower)) return "passed_local_died_prod";
  return null;
}

function slugifyId(raw: string, fallbackSuffix: string): string {
  const base = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  const combined = `${base || "entry"}-${fallbackSuffix}`
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 62);
  return combined.length >= 3 ? combined : `entry-${fallbackSuffix.slice(0, 8)}`;
}

function extractIso2026Date(rawTimestamp: string): string | null {
  const m = /^(2026-\d{2}-\d{2})/.exec(rawTimestamp.trim());
  if (!m) return null;
  return isValidCalendarDate(m[1]!) ? m[1]! : null;
}

function normalizeHttpsUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    // Strip credentials or fragments that could hide tokens
    parsed.username = "";
    parsed.password = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractMetricsFromText(
  text: string,
  fallbackMetrics: VerifiedMetric[],
): VerifiedMetric[] {
  const metrics: VerifiedMetric[] = [...fallbackMetrics];
  const seen = new Set(metrics.map((m) => `${m.label}:${m.value}`));

  const re =
    /\b(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:[\s-]+)(%|ms|seconds?|minutes?|hours?|MB|MiB|KB|tests?|runs?|repos?|projects?|files?|rows?|lines?|bugs?|faults?)\b/gi;
  for (const m of text.matchAll(re)) {
    if (metrics.length >= 6) break;
    const rawNum = m[1]!;
    const unit = m[2]!;
    const val = Number(rawNum.replace(/,/g, ""));
    if (!Number.isFinite(val)) continue;
    const label = `Measured ${unit.toLowerCase()} figure`;
    const key = `${label}:${val}`;
    if (seen.has(key)) continue;
    seen.add(key);
    metrics.push({
      label,
      value: val,
      unit: unit.toLowerCase(),
      raw_token: `${rawNum} ${unit}`,
    });
  }

  return metrics;
}

export function compileArchiveFromRawRecords(
  input: CompileArchiveInput,
): CompileArchiveOutput {
  const validatedHandles = validatePublicHandles({
    github: input.owner.github,
    devto: input.owner.devto,
  });
  const safeDisplayName = redactPrivateData(input.owner.display_name) || validatedHandles.github;

  const droppedRecords: DroppedIngestRecord[] = [];
  const entries: ArchiveEntry[] = [];
  const usedIds = new Set<string>();

  const allocateId = (title: string, suffix: string): string => {
    let candidate = slugifyId(title, suffix);
    let n = 2;
    while (usedIds.has(candidate)) {
      candidate = `${candidate.slice(0, 58)}-${n}`;
      n++;
    }
    usedIds.add(candidate);
    return candidate;
  };

  // 1. Ingest merged PRs
  for (const pr of input.prs ?? []) {
    const idLabel = `${pr.repo}#${pr.number}`;
    if (pr.private) {
      droppedRecords.push({ source: "pr", identifier: idLabel, reason: "private_repo" });
      continue;
    }
    const date = extractIso2026Date(pr.merged_at);
    if (!date) {
      droppedRecords.push({ source: "pr", identifier: idLabel, reason: "outside_2026" });
      continue;
    }
    const sha = pr.merge_commit_sha.trim().toLowerCase();
    const safeUrl = normalizeHttpsUrl(pr.html_url);
    if (!/^[0-9a-f]{7,40}$/.test(sha) || !safeUrl || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(pr.repo)) {
      droppedRecords.push({ source: "pr", identifier: idLabel, reason: "invalid_sha_or_url" });
      continue;
    }

    const titleClean = redactPrivateData(pr.title);
    const bodyClean = redactPrivateData(pr.body || pr.title);
    const diffClean = redactPrivateData(pr.patch_excerpt || NO_EXCERPT);


    const baseMetrics: VerifiedMetric[] = [
      {
        label: "Merged pull request number",
        value: pr.number,
        unit: "PR",
        raw_token: `#${pr.number}`,
      },
    ];
    if (typeof pr.changed_files === "number") {
      baseMetrics.push({
        label: "Changed files in pull request",
        value: pr.changed_files,
        unit: "files",
        raw_token: String(pr.changed_files),
      });
    }
    if (typeof pr.additions === "number") {
      baseMetrics.push({
        label: "Lines added",
        value: pr.additions,
        unit: "lines",
        raw_token: String(pr.additions),
      });
    }

    const failureMode = classifyFailureMode(`${titleClean} ${bodyClean}`);
    if (!failureMode) {
      droppedRecords.push({ source: "pr", identifier: idLabel, reason: "no_failure_signal" });
      continue;
    }
    const entry: ArchiveEntry = {
      id: allocateId(titleClean, `pr${pr.number}`),
      date,
      quarter: quarterFromIsoDate(date),
      month: date.slice(0, 7),
      kind: "oss_pr",
      failure_mode: failureMode,
      title: entryTitle(titleClean, `${pr.repo} #${pr.number}`),
      repo: pr.repo,
      commit_sha: sha.slice(0, 40),
      stacks: (
        pr.stacks && pr.stacks.length > 0
          ? pr.stacks.map((s) => redactPrivateData(s)).filter(Boolean)
          : [UNKNOWN_STACK]
      ).slice(0, 8),
      hypothesis: NOT_RECORDED,
      what_broke: (clip(bodyClean, 1400) || `Pull request #${pr.number} in ${pr.repo} has no description.`),
      fix_summary: `Merged pull request #${pr.number} as commit ${sha.slice(0, 10)}${filesPhrase(pr.changed_files)}.`,
      honest_limits: "Compiled automatically from public GitHub pull request data. Nobody has reviewed the failure class or the summary.",
      verified_metrics: extractMetricsFromText(bodyClean, baseMetrics).slice(0, 10),
      diff_excerpt: clip(diffClean || NO_EXCERPT, 3800),
      evidence_links: [
        {
          kind: "github_pr",
          title: `${pr.repo}#${pr.number}`,
          url: safeUrl,
        },
      ],
    };

    const parsed = ArchiveEntrySchema.safeParse(entry);
    if (parsed.success) entries.push(parsed.data);
    else droppedRecords.push({ source: "pr", identifier: idLabel, reason: "invalid_record" });
  }

  // 2. Ingest commits
  for (const c of input.commits ?? []) {
    const idLabel = `${c.repo}@${c.sha.slice(0, 10)}`;
    if (c.private) {
      droppedRecords.push({ source: "commit", identifier: idLabel, reason: "private_repo" });
      continue;
    }
    const date = extractIso2026Date(c.date);
    if (!date) {
      droppedRecords.push({ source: "commit", identifier: idLabel, reason: "outside_2026" });
      continue;
    }
    const sha = c.sha.trim().toLowerCase();
    const safeUrl = normalizeHttpsUrl(c.html_url);
    if (!/^[0-9a-f]{7,40}$/.test(sha) || !safeUrl || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(c.repo)) {
      droppedRecords.push({ source: "commit", identifier: idLabel, reason: "invalid_sha_or_url" });
      continue;
    }

    const msgClean = redactPrivateData(c.message);
    const diffClean = redactPrivateData(c.patch_excerpt || NO_EXCERPT);


    const firstLine = (msgClean.split("\n")[0] || `Commit ${sha.slice(0, 10)}`).trim();
    const titleText =
      firstLine.length >= 8 ? clip(firstLine, 210) : `${c.repo}: ${firstLine} (${sha.slice(0, 10)})`;

    const baseMetrics: VerifiedMetric[] = [];
    if (typeof c.files_changed === "number") {
      baseMetrics.push({
        label: "Files touched in commit",
        value: c.files_changed,
        unit: "files",
        raw_token: String(c.files_changed),
      });
    }
    if (typeof c.additions === "number") {
      baseMetrics.push({
        label: "Lines added in commit",
        value: c.additions,
        unit: "lines",
        raw_token: String(c.additions),
      });
    }

    const failureMode = classifyFailureMode(msgClean);
    if (!failureMode) {
      droppedRecords.push({ source: "commit", identifier: idLabel, reason: "no_failure_signal" });
      continue;
    }
    const entry: ArchiveEntry = {
      id: allocateId(titleText, sha.slice(0, 7)),
      date,
      quarter: quarterFromIsoDate(date),
      month: date.slice(0, 7),
      kind: "autopsy",
      failure_mode: failureMode,
      title: titleText,
      repo: c.repo,
      commit_sha: sha.slice(0, 40),
      stacks: (
        c.stacks && c.stacks.length > 0
          ? c.stacks.map((s) => redactPrivateData(s)).filter(Boolean)
          : [UNKNOWN_STACK]
      ).slice(0, 8),
      hypothesis: NOT_RECORDED,
      what_broke: (clip(msgClean, 1400) || `Recorded commit ${sha.slice(0, 10)} in ${c.repo}.`),
      fix_summary: `Committed as ${sha.slice(0, 10)} to ${c.repo}${filesPhrase(c.files_changed)}.`,
      honest_limits: "Compiled automatically from public GitHub commit data. Nobody has reviewed the failure class or the summary.",
      verified_metrics: extractMetricsFromText(msgClean, baseMetrics).slice(0, 10),
      diff_excerpt: clip(diffClean || NO_EXCERPT, 3800),
      evidence_links: [
        {
          kind: "github_commit",
          title: `${c.repo}@${sha.slice(0, 10)}`,
          url: safeUrl,
        },
      ],
    };

    const parsed = ArchiveEntrySchema.safeParse(entry);
    if (parsed.success) entries.push(parsed.data);
    else droppedRecords.push({ source: "commit", identifier: idLabel, reason: "invalid_record" });
  }

  // 3. Ingest DEV articles
  for (const art of input.articles ?? []) {
    const idLabel = `devto:${art.id}`;
    const date = extractIso2026Date(art.published_at);
    if (!date) {
      droppedRecords.push({ source: "article", identifier: idLabel, reason: "outside_2026" });
      continue;
    }
    const safeUrl = normalizeHttpsUrl(art.url);
    if (!safeUrl) {
      droppedRecords.push({ source: "article", identifier: idLabel, reason: "invalid_sha_or_url" });
      continue;
    }

    const titleClean = redactPrivateData(art.title ?? "");
    const bodyClean = redactPrivateData(art.body_markdown || art.description || art.title || "");

    const rawTags = Array.isArray(art.tag_list)
      ? art.tag_list.filter((t) => typeof t === "string")
      : typeof art.tag_list === "string"
        ? art.tag_list.split(",").map((t) => t.trim()).filter(Boolean)
        : [];
    const stacks = (
      rawTags.length > 0
        ? rawTags.map((t) => redactPrivateData(t).slice(0, 60)).filter(Boolean)
        : ["Software Engineering"]
    ).slice(0, 8);

    const repoSlug =
      art.associated_repo && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(art.associated_repo)
        ? art.associated_repo
        : undefined;
    const sha =
      art.associated_sha && /^[0-9a-f]{7,40}$/i.test(art.associated_sha)
        ? art.associated_sha.toLowerCase()
        : undefined;

    const baseMetrics: VerifiedMetric[] = [];
    if (typeof art.reading_time_minutes === "number") {
      baseMetrics.push({
        label: "DEV article reading time",
        value: art.reading_time_minutes,
        unit: "minutes",
        raw_token: `${art.reading_time_minutes} min`,
      });
    }
    if (typeof art.public_reactions_count === "number") {
      baseMetrics.push({
        label: "Public article reactions at compile time",
        value: art.public_reactions_count,
        unit: "reactions",
        raw_token: String(art.public_reactions_count),
      });
    }

    const links: EvidenceLink[] = [
      {
        kind: "devto_article",
        title: clip(titleClean || `DEV article ${art.id}`, 190),
        url: safeUrl,
      },
    ];

    const failureMode = classifyFailureMode(`${titleClean} ${bodyClean}`);
    if (!failureMode) {
      droppedRecords.push({ source: "article", identifier: idLabel, reason: "no_failure_signal" });
      continue;
    }
    const entry: ArchiveEntry = {
      id: allocateId(titleClean || "article", `dev${art.id}`),
      date,
      quarter: quarterFromIsoDate(date),
      month: date.slice(0, 7),
      kind: "investigation",
      failure_mode: failureMode,
      title: entryTitle(titleClean, `DEV article ${art.id}`),
      ...(repoSlug ? { repo: repoSlug } : {}),
      ...(sha ? { commit_sha: sha } : {}),
      stacks,
      hypothesis: NOT_RECORDED,
      what_broke: (clip(bodyClean, 1400) || titleClean),
      fix_summary: `Written up on DEV on ${date}. The linked article has the details.`,
      honest_limits: "Compiled automatically from public DEV article data. Nobody has reviewed the failure class or the summary.",
      verified_metrics: extractMetricsFromText(
        `${titleClean} ${bodyClean}`,
        baseMetrics,
      ).slice(0, 10),
      diff_excerpt: NO_EXCERPT,
      evidence_links: links,
    };

    const parsed = ArchiveEntrySchema.safeParse(entry);
    if (parsed.success) entries.push(parsed.data);
    else droppedRecords.push({ source: "article", identifier: idLabel, reason: "invalid_record" });
  }

  entries.sort(
    (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
  );

  const maxEntries = Math.max(1, Math.min(200, input.maxEntries ?? 50));
  const capped = entries.slice(0, maxEntries);
  if (capped.length === 0) {
    const routine = droppedRecords.filter((d) => d.reason === "no_failure_signal").length;
    throw new Error(
      routine > 0
        ? `None of the ${routine} public records describe a failure, so there is nothing to file.`
        : "No usable public records from 2026 were found.",
    );
  }

  const bundle = ArchiveBundleSchema.parse({
    schema_version: "fieldnotes-2026.v1",
    owner: {
      display_name: safeDisplayName,
      github: validatedHandles.github,
      ...(validatedHandles.devto ? { devto: validatedHandles.devto } : {}),
    },
    generated_at: input.generatedAt ?? new Date().toISOString(),
    entries: capped,
  });

  return {
    bundle,
    droppedRecords,
    warnings: [],
  };
}

async function safeFetchJson<T>(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = 10000,
): Promise<T> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !ALLOWED_PUBLIC_HOSTS.has(parsed.hostname)) {
    throw new Error(`Disallowed public ingest host: ${parsed.origin}`);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(parsed.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json",
        // Browsers send their own User-Agent; adding one there would force a CORS preflight.
        ...(typeof window === "undefined"
          ? { "User-Agent": "fieldnotes-2026" }
          : {}),
      },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      if (res.status === 403 || res.status === 429) {
        throw new Error(
          `${parsed.hostname} is rate limiting anonymous requests. Try again in an hour.`,
        );
      }
      if (res.status === 404 || res.status === 422) {
        throw new Error(`${parsed.hostname} has no public records for that name. Check the spelling.`);
      }
      throw new Error(`${parsed.hostname} is not answering properly (HTTP ${res.status}). Try again later.`);
    }
    return (await res.json().catch(() => {
      throw new Error(`${parsed.hostname} sent an answer this page cannot read. Try again later.`);
    })) as T;
  } finally {
    clearTimeout(timer);
  }
}

export interface PublicHandleBuildOptions {
  github: string;
  devto?: string;
  displayName?: string;
  maxEntries?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface GithubFile {
  filename?: string;
  patch?: string;
}

interface CommitSearchItem {
  sha?: string;
  html_url?: string;
  commit?: { message?: string; author?: { date?: string } };
  repository?: { full_name?: string; private?: boolean };
}

interface CommitDetail {
  stats?: { additions?: number; deletions?: number };
  files?: GithubFile[];
}

interface PrDetail {
  merge_commit_sha?: string;
  merged_at?: string;
  body?: string | null;
  additions?: number;
  deletions?: number;
  changed_files?: number;
}

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript",
  py: "Python", go: "Go", rs: "Rust", rb: "Ruby", php: "PHP", java: "Java", kt: "Kotlin",
  swift: "Swift", dart: "Dart", cs: "C#", c: "C", h: "C", cpp: "C++", sql: "SQL",
  css: "CSS", html: "HTML", vue: "Vue", svelte: "Svelte", sh: "Shell", md: "Markdown",
};

/** Languages actually present in the changed files. */
export function stacksFromFiles(files: readonly GithubFile[]): string[] {
  const seen = new Set<string>();
  for (const f of files) {
    const ext = /\.([a-z0-9]+)$/i.exec(f.filename ?? "")?.[1]?.toLowerCase();
    const lang = ext ? LANGUAGE_BY_EXTENSION[ext] : undefined;
    if (lang) seen.add(lang);
  }
  return [...seen].slice(0, 8);
}

/** First real hunk of a changed source file, preferring code over docs and lockfiles. */
export function excerptFromFiles(files: readonly GithubFile[]): string | undefined {
  const withPatch = files.filter(
    (f) => f.patch && !/(?:^|\/)(?:package-lock\.json|.*\.lock|pnpm-lock\.yaml|.*\.min\.\w+|(?:dist|build|vendor)\/.*)$/.test(f.filename ?? ""),
  );
  const pick =
    withPatch.find((f) => !/\.(?:md|txt|json|ya?ml)$/i.test(f.filename ?? "")) ?? withPatch[0];
  return pick?.patch?.split("\n").slice(0, 14).join("\n");
}

/** Fix-like messages first, at most three per repository, so one busy repo can't fill the archive. */
export function pickCommits(
  items: readonly CommitSearchItem[],
  limit: number,
): CommitSearchItem[] {
  const perRepo = new Map<string, number>();
  const ranked = [...items].sort(
    (a, b) =>
      Number(FIX_WORDS.test(b.commit?.message ?? "")) -
      Number(FIX_WORDS.test(a.commit?.message ?? "")),
  );
  const out: CommitSearchItem[] = [];
  for (const item of ranked) {
    const repo = item.repository?.full_name;
    if (!repo || !item.sha || /^Merge (?:branch|pull request)/.test(item.commit?.message ?? "")) continue;
    const n = perRepo.get(repo) ?? 0;
    if (n >= 3) continue;
    perRepo.set(repo, n + 1);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

/** Anonymous GitHub allows 60 core requests an hour, so one build uses at most 24 of them. */
const MAX_PR_DETAILS = 10;
const MAX_COMMIT_DETAILS = 14;

/**
 * Compiles an archive from public data only: merged pull requests and commits from GitHub search
 * (the events feed covers about a month and no longer lists commits), plus DEV articles.
 */
export async function buildArchiveFromPublicHandles(
  options: PublicHandleBuildOptions,
): Promise<CompileArchiveOutput> {
  const handles = validatePublicHandles({
    github: options.github,
    devto: options.devto,
  });
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const get = <T>(url: string) => safeFetchJson<T>(url, fetchImpl, options.timeoutMs);

  const warnings: string[] = [];
  const commits: RawGithubCommitRecord[] = [];
  const prs: RawGithubPrRecord[] = [];
  const user = encodeURIComponent(handles.github);

  const attempt = async (what: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      warnings.push(`${what} could not be read. ${reason}`);
    }
  };

  await attempt("Merged pull requests", async () => {
    const found = await get<{ items?: Array<Record<string, unknown>> }>(
      `https://api.github.com/search/issues?q=type:pr+author:${user}+is:merged+merged:2026-01-01..2026-12-31&per_page=${MAX_PR_DETAILS}`,
    );
    for (const item of (found.items ?? []).filter(Boolean)) {
      const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/.exec(String(item.html_url));
      if (!m) continue;
      const base = `https://api.github.com/repos/${m[1]}/pulls/${m[2]}`;
      await attempt(`Pull request ${m[1]}#${m[2]}`, async () => {
        const detail = await get<PrDetail>(base);
        if (!detail.merge_commit_sha || !detail.merged_at) return;
        prs.push({
          repo: m[1]!,
          number: Number(m[2]),
          merge_commit_sha: detail.merge_commit_sha,
          merged_at: detail.merged_at,
          title: String(item.title ?? ""),
          body: detail.body ?? undefined,
          html_url: String(item.html_url),
          additions: detail.additions,
          deletions: detail.deletions,
          changed_files: detail.changed_files,
        });
      });
    }
  });

  await attempt("Commits", async () => {
    const found = await get<{ items?: CommitSearchItem[] }>(
      `https://api.github.com/search/commits?q=author:${user}+author-date:2026-01-01..2026-12-31&sort=author-date&per_page=100`,
    );
    for (const item of pickCommits((found.items ?? []).filter(Boolean), MAX_COMMIT_DETAILS)) {
      const repo = item.repository!.full_name!;
      await attempt(`Commit ${repo}@${item.sha!.slice(0, 7)}`, async () => {
        const detail = await get<CommitDetail>(
          `https://api.github.com/repos/${repo}/commits/${item.sha}`,
        );
        const files = detail.files ?? [];
        commits.push({
          repo,
          sha: item.sha!,
          date: item.commit?.author?.date ?? "",
          message: item.commit?.message ?? "",
          html_url: `https://github.com/${repo}/commit/${item.sha}`,
          private: item.repository?.private,
          stacks: stacksFromFiles(files),
          additions: detail.stats?.additions,
          deletions: detail.stats?.deletions,
          files_changed: files.length,
          patch_excerpt: excerptFromFiles(files),
        });
      });
    }
  });

  const articles: RawDevtoArticleRecord[] = [];
  if (handles.devto) {
    await attempt("DEV articles", async () => {
      // state=all includes articles too new for DEV's default filter
      const found = await get<RawDevtoArticleRecord[]>(
        `https://dev.to/api/articles?username=${encodeURIComponent(handles.devto!)}&state=all&per_page=50`,
      );
      articles.push(
        ...found.filter((a) => typeof a?.id === "number" && typeof a.title === "string" && typeof a.published_at === "string"),
      );
    });
  }

  if (commits.length + prs.length + articles.length === 0) {
    throw new Error(
      warnings[0] ?? `No public 2026 work was found for ${handles.github}.`,
    );
  }

  let compiled: CompileArchiveOutput;
  try {
    compiled = compileArchiveFromRawRecords({
    owner: {
      display_name: options.displayName ?? handles.github,
      github: handles.github,
      devto: handles.devto,
    },
    commits,
    prs,
    articles,
    maxEntries: options.maxEntries,
  });
  } catch (err) {
    // A source that failed to load may be the real reason nothing was left
    throw new Error([err instanceof Error ? err.message : String(err), ...warnings.slice(0, 2)].join(" "));
  }
  return { ...compiled, warnings };
}
