import { z } from "zod";

export const FAILURE_MODES = [
  "passed_local_died_prod",
  "concurrency_locks",
  "api_sunset_trap",
  "security_disclosure",
  "agent_trace_bug",
] as const;

export type FailureMode = (typeof FAILURE_MODES)[number];

export const FAILURE_MODE_LABELS: Record<FailureMode, string> = {
  passed_local_died_prod: "Looked fine, then failed",
  concurrency_locks: "Concurrency & Locks",
  api_sunset_trap: "API Sunset Traps",
  security_disclosure: "Security Disclosures",
  agent_trace_bug: "Agent Trace Bugs",
};

export const ENTRY_KINDS = [
  "autopsy",
  "investigation",
  "advisory",
  "oss_pr",
] as const;

export type EntryKind = (typeof ENTRY_KINDS)[number];

export const QUARTER_IDS = [
  "2026-Q1",
  "2026-Q2",
  "2026-Q3",
  "2026-Q4",
] as const;

export type QuarterId = (typeof QUARTER_IDS)[number];

export const EVIDENCE_LINK_KINDS = [
  "github_repo",
  "github_commit",
  "github_pr",
  "github_advisory",
  "devto_article",
  "live_demo",
] as const;

export type EvidenceLinkKind = (typeof EVIDENCE_LINK_KINDS)[number];

export function isValidCalendarDate(isoDate: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function quarterFromIsoDate(isoDate: string): QuarterId {
  const month = Number(isoDate.slice(5, 7));
  if (month <= 3) return "2026-Q1";
  if (month <= 6) return "2026-Q2";
  if (month <= 9) return "2026-Q3";
  return "2026-Q4";
}

export const VerifiedMetricSchema = z.object({
  label: z.string().min(2).max(160),
  value: z.number().finite(),
  unit: z.string().min(1).max(40),
  raw_token: z.string().min(1).max(60),
  context: z.string().max(240).optional(),
});

export type VerifiedMetric = z.infer<typeof VerifiedMetricSchema>;

export const EvidenceLinkSchema = z.object({
  kind: z.enum(EVIDENCE_LINK_KINDS),
  title: z.string().min(2).max(200),
  url: z
    .string()
    .url()
    .refine((u) => {
      try {
        const parsed = new URL(u);
        return parsed.protocol === "https:";
      } catch {
        return false;
      }
    }, "Evidence URL must use https://"),
});

export type EvidenceLink = z.infer<typeof EvidenceLinkSchema>;

/** Where `diff_excerpt` was copied from. Optional, because bundles built by the importer do not have it. */
export const ExcerptSourceSchema = z.object({
  kind: z.enum(["commit_diff", "file"]),
  path: z.string().min(1).max(300),
  url: z
    .string()
    .url()
    .refine((u) => {
      try {
        const parsed = new URL(u);
        return parsed.protocol === "https:" && parsed.host === "github.com";
      } catch {
        return false;
      }
    }, "Excerpt source URL must be on https://github.com"),
});

export type ExcerptSource = z.infer<typeof ExcerptSourceSchema>;

export const ArchiveEntrySchema = z
  .object({
    id: z
      .string()
      .regex(
        /^[a-z0-9][a-z0-9-]{2,63}$/,
        "Entry id must be a 3-64 char lowercase kebab-case slug",
      ),
    date: z
      .string()
      .regex(/^2026-\d{2}-\d{2}$/, "Entry date must be in YYYY-MM-DD (2026)")
      .refine(isValidCalendarDate, "Entry date must be a real calendar date"),
    quarter: z.enum(QUARTER_IDS),
    month: z.string().regex(/^2026-(0[1-9]|1[0-2])$/),
    kind: z.enum(ENTRY_KINDS),
    failure_mode: z.enum(FAILURE_MODES),
    title: z.string().min(8).max(220),
    repo: z
      .string()
      .regex(
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/,
        "Repo must be in owner/name format",
      )
      .optional(),
    commit_sha: z
      .string()
      .regex(
        /^[0-9a-f]{7,40}$/,
        "commit_sha must be 7-40 lowercase hexadecimal characters",
      )
      .optional(),
    stacks: z.array(z.string().min(1).max(60)).min(1).max(12),
    hypothesis: z.string().min(15).max(1200),
    what_broke: z.string().min(1).max(1600),
    fix_summary: z.string().min(15).max(1600),
    honest_limits: z.string().min(10).max(1000),
    verified_metrics: z.array(VerifiedMetricSchema).max(20),
    diff_excerpt: z.string().min(10).max(4000),
    excerpt_source: ExcerptSourceSchema.optional(),
    evidence_links: z.array(EvidenceLinkSchema).min(1).max(10),
  })
  .superRefine((entry, ctx) => {
    const expectedQuarter = quarterFromIsoDate(entry.date);
    if (entry.quarter !== expectedQuarter) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quarter"],
        message: `quarter ${entry.quarter} does not match date ${entry.date} (${expectedQuarter})`,
      });
    }
    const expectedMonth = entry.date.slice(0, 7);
    if (entry.month !== expectedMonth) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["month"],
        message: `month ${entry.month} does not match date ${entry.date} (${expectedMonth})`,
      });
    }
  });

export type ArchiveEntry = z.infer<typeof ArchiveEntrySchema>;

export const ArchiveOwnerSchema = z.object({
  display_name: z.string().min(1).max(80),
  github: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/),
  devto: z
    .string()
    .regex(/^[A-Za-z0-9_]{1,40}$/)
    .optional(),
});

export type ArchiveOwner = z.infer<typeof ArchiveOwnerSchema>;

export const ArchiveBundleSchema = z
  .object({
    schema_version: z.literal("fieldnotes-2026.v1"),
    owner: ArchiveOwnerSchema,
    generated_at: z.string().datetime({ offset: true }),
    embedding_model: z.string().min(3).max(120).optional(),
    entries: z.array(ArchiveEntrySchema).min(1).max(200),
  })
  .superRefine((bundle, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < bundle.entries.length; i++) {
      const e = bundle.entries[i]!;
      if (seen.has(e.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["entries", i, "id"],
          message: `Duplicate entry id: ${e.id}`,
        });
      }
      seen.add(e.id);
    }
  });

export type ArchiveBundle = z.infer<typeof ArchiveBundleSchema>;
