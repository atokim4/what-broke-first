import { describe, expect, it } from "vitest";
import { findPrivateData, redactPrivateData, stripInvisible } from "../src/privacy-guard.js";

// Joined at run time, so no key-shaped text is stored in the source
const googleKey = ["AIza", "SyFakeTestTokenValue1234567890"].join("");
const githubToken = ["ghp_", "1234567890abcdefghijklmnopqrstuv"].join("");

describe("private data in imported records", () => {
  it("removes keys, emails, phone numbers and home folders", () => {
    const sample = `Dev <person@example.org> +1 415 555 0199 key=${googleKey} pat=${githubToken} dir=/home/alice/app`;
    expect(findPrivateData(sample).sort()).toEqual(["email", "home folder", "phone", "secret"]);
    const clean = redactPrivateData(sample);
    expect(findPrivateData(clean)).toEqual([]);
    expect(clean).toContain("[removed key]");
  });

  it("sees through zero-width characters", () => {
    expect(findPrivateData("person\u200B@example.org")).toEqual(["email"]);
    expect(stripInvisible("a\u202Eb\u0007c\n")).toBe("abc\n");
  });

  it("leaves ordinary diffs and links alone", () => {
    const diff = "+const n = 12 + 30;\n-import x from '@scope/pkg';\n https://example.org/home/page";
    expect(redactPrivateData(diff)).toBe(diff);
  });
});
