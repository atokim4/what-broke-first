import { useRef, useState, type FormEvent } from "react";
import { findPages, sourceLinkOf, type FoundPage, type QuotedField } from "../find.js";
import type { ArchiveBundle } from "../schema.js";
import { formatEmbeddingGemmaQuery } from "../search.js";
import { SUGGESTED_QUESTIONS } from "../suggested-questions.js";
import type { StoredVectors } from "../vector-file.js";
import { shortDate, stampFor } from "./format.js";
import type { EmbedderState } from "./use-embedder.js";

interface Props {
  bundle: ArchiveBundle;
  guessed: boolean;
  vectors: StoredVectors | null;
  embedder: EmbedderState;
  onLoadEmbedder: () => void;
}

interface Search {
  query: string;
  pages: FoundPage[];
  by: "meaning" | "words";
  problem?: string;
}

export function FinderView({ bundle, guessed, vectors, embedder, onLoadEmbedder }: Props) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const find = async (text: string) => {
    const q = text.trim();
    if (!q) return;
    const turn = ++latest.current;
    setQuery(q);
    let vector = vectors && Object.hasOwn(vectors.questions, q) ? vectors.questions[q] : undefined;
    let problem: string | undefined;
    if (!vector && vectors && embedder.status === "ready") {
      setBusy(true);
      try {
        vector = await embedder.embed(formatEmbeddingGemmaQuery(q));
      } catch (err) {
        problem = err instanceof Error ? err.message : String(err);
      }
      // A newer search has taken over while the model was busy
      if (turn !== latest.current) return;
    }
    setBusy(false);
    const semantic = vector && vectors ? { query: vector, vectors } : undefined;
    setSearch({
      query: q,
      pages: findPages(bundle, q, semantic),
      by: semantic ? "meaning" : "words",
      ...(problem ? { problem } : {}),
    });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void find(query);
  };

  return (
    <div className="finder">
      <section>
        <h2>Find the page</h2>
        <p className="intro">
          Describe a problem. You get up to three pages, each with the passage that fits best, copied
          as it stands. Nothing here is written for you.
        </p>
        <form className="finder-form" onSubmit={submit} role="search">
          <label htmlFor="problem">What went wrong?</label>
          <div>
            <input
              id="problem"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="token refresh ran twice"
              autoComplete="off"
            />
            <button type="submit" disabled={!query.trim()}>
              Find
            </button>
          </div>
        </form>
        {vectors && (
          <ul className="suggested" aria-label="Examples">
            {SUGGESTED_QUESTIONS.map((q) => (
              <li key={q}>
                <button type="button" className="text-button" onClick={() => void find(q)}>
                  {q}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div aria-live="polite" aria-busy={busy}>
          {busy && <p className="searching">Reading the question…</p>}
          {search && !busy && <Results search={search} guessed={guessed} />}
        </div>
      </section>

      <aside>
        <MeaningSearch state={embedder} available={vectors !== null} onLoad={onLoadEmbedder} />
      </aside>
    </div>
  );
}

const FIELD_LABEL: Record<QuotedField, string> = {
  hypothesis: "What I expected",
  what_broke: "What broke",
  fix_summary: "What changed",
  honest_limits: "What this does not show",
  diff_excerpt: "From the public repository",
};

function Results({ search, guessed }: { search: Search; guessed: boolean }) {
  const { pages, by, problem, query } = search;
  return (
    <section className="found" aria-labelledby="found-title">
      <h3 id="found-title">
        {pages.length === 0
          ? `No page is close enough to "${query}"`
          : `${pages.length === 1 ? "One page" : `${pages.length} pages`} for "${query}"`}
      </h3>
      <p className="how">
        Searched by {by}.{problem && ` The model did not answer: ${problem}.`}
        {pages.length === 0 && " So nothing is shown. Other words may work, or it is not in here."}
      </p>
      <ol>
        {pages.map(({ entry, quote }) => {
          const source = sourceLinkOf(entry);
          const label =
            quote?.field === "what_broke" && guessed ? "What the record says" : quote && FIELD_LABEL[quote.field];
          return (
            <li key={entry.id}>
              <h4>
                <a href={`#/entry/${entry.id}`}>{entry.title}</a>
              </h4>
              <p className="entry-meta">
                {shortDate(entry.date)} · {stampFor(entry.failure_mode, guessed)}
              </p>
              {quote ? (
                <figure>
                  <figcaption>{label}</figcaption>
                  {quote.field === "diff_excerpt" ? (
                    <pre tabIndex={0} aria-label="Code excerpt">
                      <code>{quote.text}</code>
                    </pre>
                  ) : (
                    <blockquote>{quote.text}</blockquote>
                  )}
                </figure>
              ) : (
                <p className="how">The title, repository or stack matched.</p>
              )}
              <a className="path" href={source.url} target="_blank" rel="noreferrer">
                {source.title}
              </a>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function MeaningSearch({
  state,
  available,
  onLoad,
}: {
  state: EmbedderState;
  available: boolean;
  onLoad: () => void;
}) {
  return (
    <section>
      <h3>Search by meaning</h3>
      {!available ? (
        <p>This archive has no stored vectors, so it is searched by words.</p>
      ) : state.status === "ready" ? (
        <p className="ok">EmbeddingGemma is running in this tab. What you type stays here.</p>
      ) : state.status === "loading" ? (
        <>
          <p role="status">Loading EmbeddingGemma, {state.loadedMb} of about 218 MB</p>
          <progress max={218} value={state.loadedMb} aria-label="Model download" />
        </>
      ) : (
        <>
          <p>
            The examples already use it. Your own words are matched as words until you load Google's
            EmbeddingGemma into this browser. It is cached afterwards and takes well over 1 GB of memory
            while it runs, so use a computer rather than a phone.
          </p>
          {state.status === "failed" && (
            <p className="bad" role="alert">
              It did not load: {state.error}. Search by words still works.
            </p>
          )}
          <button type="button" onClick={onLoad}>
            {state.status === "failed" ? "Try again (218 MB)" : "Load EmbeddingGemma (218 MB)"}
          </button>
        </>
      )}
    </section>
  );
}
