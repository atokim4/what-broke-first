import { FAILURE_MODE_LABELS, type FailureMode, type VerifiedMetric } from "../schema.js";

export const STAMP: Record<FailureMode, string> = {
  passed_local_died_prod: "Looked fine",
  concurrency_locks: "Concurrency",
  api_sunset_trap: "Sunset trap",
  security_disclosure: "Security",
  agent_trace_bug: "Agent bug",
};

/**
 * In a compiled archive the first class only means "the wording mentions a fix", and nothing
 * in the public record says it reached production.
 */
export const stampFor = (mode: FailureMode, guessed: boolean) =>
  guessed && mode === "passed_local_died_prod" ? "Bug fix" : STAMP[mode];
export const laneFor = (mode: FailureMode, guessed: boolean) =>
  guessed && mode === "passed_local_died_prod" ? "Bugs and fixes" : FAILURE_MODE_LABELS[mode];

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

export const dayOf = (iso: string) => String(Number(iso.slice(8, 10)));
export const monthOf = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1]!;
export const shortDate = (iso: string) => `${dayOf(iso)} ${monthOf(iso)}`;
export const shortSha = (sha: string) => sha.slice(0, 10);

/** "64 of 64" + "libraries" needs its unit; "954 ms" already has it. */
export function metricText(m: VerifiedMetric): string {
  const token = m.raw_token.toLowerCase();
  const unit = m.unit.toLowerCase();
  return token.includes(unit) || (unit === "minutes" && token.includes("min"))
    ? m.raw_token
    : `${m.raw_token} ${m.unit}`;
}
