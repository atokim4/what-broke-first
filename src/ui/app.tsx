import { useEffect, useMemo, useState } from "react";
import ledger from "../data/sunnatulla-2026.json" with { type: "json" };
import { NOT_RECORDED } from "../ingest.js";
import { ArchiveBundleSchema, type ArchiveBundle } from "../schema.js";
import { BuildView } from "./build.js";
import { NotebookView } from "./notebook.js";
import { useEmbedder } from "./use-embedder.js";
import type { StoredVectors } from "../vector-file.js";
import { FinderView } from "./finder.js";
import { fetchStoredVectors } from "./vectors.js";
import { shortDate } from "./format.js";

const CURATED = ArchiveBundleSchema.parse(ledger);

interface OpenArchive {
  bundle: ArchiveBundle;
  from: "curated" | "compiled" | "file";
  /** Changes with every opened archive, so no filter or result carries over. */
  serial: number;
}

type Route =
  | { view: "notebook"; entryId?: string }
  | { view: "find" }
  | { view: "build" };

function readRoute(): Route {
  const [, view, id] = location.hash.split("/");
  if (view === "find") return { view };
  if (view === "build") return { view };
  if (view === "entry" && id) return { view: "notebook", entryId: id };
  return { view: "notebook" };
}

const TABS = [
  { view: "notebook", href: "#/", label: "Notebook" },
  { view: "find", href: "#/find", label: "Find the page" },
  { view: "build", href: "#/build", label: "Build yours" },
] as const;

export function App() {
  const [route, setRoute] = useState(readRoute);
  const [archive, setArchive] = useState<OpenArchive>({ bundle: CURATED, from: "curated", serial: 0 });
  const [vectors, setVectors] = useState<StoredVectors | null>(null);
  const [embedder, loadEmbedder] = useEmbedder();

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    // Without the vectors the archive still searches by words
    fetchStoredVectors().then(setVectors, () => setVectors(null));
  }, []);

  const { bundle, from, serial } = archive;
  const imported = from !== "curated";
  const guessed = bundle.entries.some((e) => e.hypothesis === NOT_RECORDED);
  const dates = useMemo(() => bundle.entries.map((e) => e.date).sort(), [bundle]);
  const span = `${shortDate(dates[0]!)} to ${shortDate(dates.at(-1)!)} 2026`;

  const open = (next: ArchiveBundle, source: OpenArchive["from"]) => {
    setArchive({ bundle: next, from: source, serial: serial + 1 });
    location.hash = "#/";
  };

  return (
    <div className="page">
      <header className="masthead">
        <div>
          <h1>What broke first</h1>
          <p className="lede">
            {imported
              ? `The 2026 archive of ${bundle.owner.display_name}, ${from === "file" ? "opened from a file" : "compiled in this tab from public records"} and filed by how things failed. It is gone when you reload, unless you save it under Build yours.`
              : "The last six weeks of my 2026 as an engineer, filed by how things failed. Each page has what I expected, what broke, the numbers, what they do not show, and a link to the public code."}
          </p>
        </div>
        <dl className="colophon">
          <div>
            <dt>Kept by</dt>
            <dd>
              <a href={`https://github.com/${bundle.owner.github}`}>{bundle.owner.display_name}</a>
            </dd>
          </div>
          <div>
            <dt>Entries</dt>
            <dd>{bundle.entries.length}</dd>
          </div>
          <div>
            <dt>Covers</dt>
            <dd>{span}</dd>
          </div>
        </dl>
      </header>

      <nav className="tabs" aria-label="Views">
        {TABS.map((t) => (
          <a key={t.view} href={t.href} aria-current={route.view === t.view ? "page" : undefined}>
            {t.label}
          </a>
        ))}
        {imported && (
          <button type="button" className="text-button" onClick={() => open(CURATED, "curated")}>
            Back to Sunnatulla's archive
          </button>
        )}
      </nav>

      <main>
        {route.view === "notebook" && !imported && <Opening />}
        {route.view === "notebook" && (
          <NotebookView
            key={serial}
            bundle={bundle}
            guessed={guessed}
            vectors={imported ? null : vectors}
            entryId={route.entryId}
          />
        )}
        {/* Both stay mounted, so a search or a finished compile survives a look at another view */}
        <div hidden={route.view !== "find"}>
          <FinderView
            key={serial}
            bundle={bundle}
            guessed={guessed}
            vectors={imported ? null : vectors}
            embedder={embedder}
            onLoadEmbedder={loadEmbedder}
          />
        </div>
        <div hidden={route.view !== "build"}>
          <BuildView onOpen={open} current={bundle} />
        </div>
      </main>

      <footer>
        <p>
          Runs entirely in your browser. No account, no tracking, no server of its own. The code is
          MIT licensed.
        </p>
      </footer>
    </div>
  );
}

function Opening() {
  return (
    <section className="opening" aria-label="How it went">
      <p>
        This is not the whole year. It runs from 17 November to 28 December, 18 pages in date order.
        The first thing that broke gave no error at all:{" "}
        <a href="#/entry/pgvector-small-tenant-recall">a vector search</a> that returned 0 rows for 90%
        of the queries from the smallest customers in my test. The last two had every local check green:{" "}
        <a href="#/entry/expo-49-to-58-takeover">an upgraded Expo app</a> that stayed blank in 1 of 3
        cold starts, and <a href="#/entry/supabase-edge-cpu-546">a Supabase function</a> that was killed
        on its first live run.
      </p>
      <p>
        Five of the 18 pages are that kind: they looked fine until a harder test or the live host. No
        other kind has more. Page dates follow the work or its write-up, so a linked commit can be from
        another day.
      </p>
    </section>
  );
}
