/** Bidirectional overrides, zero-width characters and control characters. Newlines and tabs stay. */
const INVISIBLE_RE =
  /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]|[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

/** What must not travel from a commit message into an archive file, and what replaces it. */
const PRIVATE_PATTERNS: ReadonlyArray<{ name: string; re: RegExp; replacement: string }> = [
  {
    name: "secret",
    re: /\bAIza[\w-]{20,}|\bsk-[\w-]{16,}|\bgh[opusr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bnfp_[A-Za-z0-9]{16,}|\bshp(?:ss|at|ca)_[A-Za-z0-9]{16,}|\bwhsec_[A-Za-z0-9]{16,}|\bATATT[\w=+-]{20,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[\w-]{12,}\.eyJ[\w-]{12,}\.[\w-]{8,}/g,
    replacement: "[removed key]",
  },
  {
    name: "email",
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: "[removed email]",
  },
  {
    name: "phone",
    re: /(?<!\w)\+\d{1,3}(?:[\s.-]?\d{2,4}){3,4}\b/g,
    replacement: "[removed phone]",
  },
  {
    name: "home folder",
    re: /(?<![\w.])\/(?:home|Users)\/[\w.-]+/g,
    replacement: "[removed path]",
  },
];

export function stripInvisible(input: string): string {
  return input.replace(INVISIBLE_RE, "");
}

/** Names of the private patterns found in a text. Empty when it is clean. */
export function findPrivateData(input: string): string[] {
  const text = stripInvisible(input);
  return PRIVATE_PATTERNS.filter(({ re }) => text.search(re) >= 0).map(({ name }) => name);
}

/**
 * Cleans text taken from public commits, pull requests and articles before it is stored.
 * HTML is left as it is: the page renders every field as text, never as markup.
 */
export function redactPrivateData(input: string): string {
  let text = stripInvisible(input).replace(/<!--[\s\S]*?-->/g, "");
  for (const { re, replacement } of PRIVATE_PATTERNS) text = text.replace(re, replacement);
  return text.trim();
}
