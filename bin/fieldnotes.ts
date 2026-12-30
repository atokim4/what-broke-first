#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ArchiveBundleSchema } from "../src/schema.js";
import { findPages, sourceLinkOf } from "../src/find.js";
import {
  buildArchiveFromPublicHandles,
  compileArchiveFromRawRecords,
  type CompileArchiveInput,
} from "../src/ingest.js";

const readBundle = (path: string) =>
  ArchiveBundleSchema.parse(JSON.parse(readFileSync(resolve(path), "utf8")));

function loadDefaultBundlePath(): string {
  const here = fileURLToPath(new URL(".", import.meta.url));
  return resolve(here, "../src/data/sunnatulla-2026.json");
}

function parseFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

const USAGE = `Usage: npm run cli -- <command>

  verify [archive.json]                          check an archive file against the schema
  search <words> [--bundle archive.json]         print up to three pages, each with one quoted passage
  compile --github <name> [--devto <name>] [--out archive.json]
  compile --fixtures <records.json> [--out archive.json]`;

export async function runCli(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(USAGE);
    return 0;
  }

  if (cmd === "verify") {
    const targetPath = rest[0] && !rest[0].startsWith("--")
      ? resolve(rest[0])
      : loadDefaultBundlePath();
    const bundle = readBundle(targetPath);
    console.log(
      JSON.stringify(
        {
          ok: true,
          owner: bundle.owner,
          entries: bundle.entries.length,
          schema_version: bundle.schema_version,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  if (cmd === "search") {
    const query = rest.filter((a, i) => !a.startsWith("--") && rest[i - 1] !== "--bundle").join(" ");
    if (!query.trim()) throw new Error("search needs some words to look for");
    const pages = findPages(readBundle(parseFlag(rest, "--bundle") ?? loadDefaultBundlePath()), query);
    if (pages.length === 0) console.log("No page is close enough, so nothing is shown.");
    for (const { entry, quote } of pages) {
      console.log(`${entry.date}  ${entry.title}`);
      if (quote) console.log(`  ${quote.field}: ${quote.text}`);
      console.log(`  ${sourceLinkOf(entry).url}\n`);
    }
    return 0;
  }

  if (cmd === "compile") {
    const github = parseFlag(rest, "--github");
    const devto = parseFlag(rest, "--devto");
    const fixturesPath = parseFlag(rest, "--fixtures");
    const outPath = parseFlag(rest, "--out");

    let compiled;
    if (fixturesPath) {
      const rawFixtures = JSON.parse(
        readFileSync(resolve(fixturesPath), "utf8"),
      ) as CompileArchiveInput;
      compiled = compileArchiveFromRawRecords({
        ...rawFixtures,
        owner: {
          display_name: rawFixtures.owner?.display_name ?? github ?? "Developer",
          github: github ?? rawFixtures.owner?.github ?? "",
          devto: devto ?? rawFixtures.owner?.devto,
        },
      });
    } else {
      if (!github) {
        throw new Error("compile requires --github <handle> or --fixtures <file.json>");
      }
      compiled = await buildArchiveFromPublicHandles({ github, devto });
    }

    const serialized = JSON.stringify(compiled.bundle, null, 2) + "\n";
    if (outPath) {
      writeFileSync(resolve(outPath), serialized, "utf8");
    } else {
      process.stdout.write(serialized);
    }
    return 0;
  }

  throw new Error(`Unknown command '${cmd}'`);
}

const isDirectExecution =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Error: ${msg}`);
      process.exitCode = 1;
    },
  );
}
