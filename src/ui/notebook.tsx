import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  FAILURE_MODES,
  type ArchiveBundle,
  type ArchiveEntry,
  type FailureMode,
} from "../schema.js";
import { searchArchive } from "../search.js";
import { Autopsy } from "./autopsy.js";
import { laneFor, stampFor, dayOf, monthOf, shortDate } from "./format.js";
import type { StoredVectors } from "../vector-file.js";
import { closestEntries } from "./vectors.js";

interface Props {
  bundle: ArchiveBundle;
  /** Failure classes were guessed from wording by the importer. */
  guessed: boolean;
  vectors: StoredVectors | null;
  entryId: string | undefined;
}

interface Column {
  key: string;
  top: string;
  bottom: string;
  gapDays?: number;
}

const MAX_DAY_COLUMNS = 14;

/** One column per day that has entries, or per month once there are too many days to read. */
function columnsFor(entries: readonly ArchiveEntry[]): { byMonth: boolean; columns: Column[] } {
  const days = [...new Set(entries.map((e) => e.date))].sort();
  if (days.length > MAX_DAY_COLUMNS) {
    const months = [...new Set(entries.map((e) => e.month))].sort();
    return {
      byMonth: true,
      columns: months.map((m) => ({ key: m, top: monthOf(m), bottom: "2026" })),
    };
  }
  return {
    byMonth: false,
    columns: days.map((d, i) => {
      const previous = days[i - 1];
      const gap = previous ? (Date.parse(d) - Date.parse(previous)) / 86_400_000 : 0;
      return { key: d, top: dayOf(d), bottom: monthOf(d), ...(gap > 7 ? { gapDays: gap } : {}) };
    }),
  };
}

export function NotebookView({ bundle, guessed, vectors, entryId }: Props) {
  const [mode, setMode] = useState<FailureMode | "">("");
  const [stack, setStack] = useState("");
  const [period, setPeriod] = useState("");
  const [query, setQuery] = useState("");
  const detail = useRef<HTMLDivElement>(null);
  const index = useRef<HTMLElement>(null);

  // Page numbers follow the order things happened
  const pageNumber = useMemo(() => {
    const order = [...bundle.entries].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
    );
    return new Map(order.map((e, i) => [e.id, i + 1]));
  }, [bundle]);

  const { byMonth, columns } = useMemo(() => columnsFor(bundle.entries), [bundle]);
  const stacks = useMemo(
    () => [...new Set(bundle.entries.flatMap((e) => e.stacks))].sort((a, b) => a.localeCompare(b)),
    [bundle],
  );
  const periods = useMemo(
    () => [...new Set(bundle.entries.flatMap((e) => [e.quarter, e.month]))].sort(),
    [bundle],
  );

  const shown = useMemo(() => {
    const isQuarter = period.includes("Q");
    const facets = {
      ...(mode ? { failure_mode: mode } : {}),
      ...(stack ? { stack } : {}),
      ...(period && isQuarter ? { quarter: period as ArchiveEntry["quarter"] } : {}),
      ...(period && !isQuarter ? { month: period } : {}),
    };
    const inFacets = searchArchive(bundle, { facets, limit: 200 })
      .map((h) => h.entry)
      .sort((a, b) => pageNumber.get(a.id)! - pageNumber.get(b.id)!);
    const q = query.trim().toLowerCase();
    if (!q) return inFacets;
    const ranked = searchArchive(bundle, { query: q, facets, limit: 200 }).map((h) => h.entry);
    // Half-typed words have no index hit yet, so plain text matches fill in behind the ranked ones
    const partial = inFacets.filter((e) =>
      `${e.title} ${e.repo ?? ""} ${e.stacks.join(" ")}`.toLowerCase().includes(q),
    );
    return [...new Set([...ranked, ...partial])];
  }, [bundle, pageNumber, mode, stack, period, query]);

  const shownIds = new Set(shown.map((e) => e.id));
  const requested = bundle.entries.find((e) => e.id === entryId);
  const selected = requested ?? shown[0];
  const filtered = Boolean(mode || stack || period || query);

  const clear = () => {
    setMode("");
    setStack("");
    setPeriod("");
    setQuery("");
  };

  /** Brings the open page into view when it is not there already. */
  const reveal = () => {
    const top = detail.current?.getBoundingClientRect().top ?? 0;
    if (top > innerHeight * 0.6 || top < 0) {
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      detail.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth" });
    }
  };

  // Pages are also opened by links: from the finder, from the opening text or from outside
  const mounted = useRef(false);
  useEffect(() => {
    if (entryId && !mounted.current) detail.current?.focus({ preventScroll: true });
    mounted.current = true;
    if (entryId) reveal();
  }, [entryId]);

  const select = (id: string) => {
    if (id === entryId) reveal();
    location.hash = `#/entry/${id}`;
  };

  return (
    <>
      <section className="matrix-section" aria-labelledby="matrix-title">
        <h2 id="matrix-title">When, and how it failed</h2>
        <div
          className="matrix"
          style={{
            ["--tracks" as string]: columns
              .map((c) => (c.gapDays ? "var(--gap) 1fr" : "1fr"))
              .join(" "),
          }}
        >
          <div className="matrix-row matrix-head" aria-hidden="true">
            <span className="lane-label" />
            {columns.map((c) => (
              <Fragment key={c.key}>
                {c.gapDays && <span className="gap-label">{c.gapDays}d</span>}
                <span className="day">
                  {c.top}
                  <small>{c.bottom}</small>
                </span>
              </Fragment>
            ))}
          </div>
          {FAILURE_MODES.map((m) => {
            const lane = bundle.entries.filter((e) => e.failure_mode === m);
            return (
              <div className="matrix-row" key={m} role="group" aria-label={laneFor(m, guessed)}>
                <button
                  type="button"
                  className="lane-label"
                  aria-pressed={mode === m}
                  onClick={() => setMode(mode === m ? "" : m)}
                  disabled={lane.length === 0}
                >
                  <span>{laneFor(m, guessed)}</span>
                  <span className="count">{lane.length}</span>
                </button>
                {columns.map((c) => (
                  <Fragment key={c.key}>
                    {c.gapDays && <span className="gap" aria-hidden="true" />}
                    <span className="cell">
                      {lane
                        .filter((e) => (byMonth ? e.month : e.date) === c.key)
                        .map((e) => (
                          <button
                            type="button"
                            key={e.id}
                            className="mark"
                            data-dim={!shownIds.has(e.id) || undefined}
                            aria-current={selected?.id === e.id || undefined}
                            aria-label={`${e.title}, ${shortDate(e.date)}`}
                            title={e.title}
                            onClick={() => select(e.id)}
                          >
                            {pageNumber.get(e.id)}
                          </button>
                        ))}
                    </span>
                  </Fragment>
                ))}
              </div>
            );
          })}
        </div>
        {guessed && (
          <p className="note">
            Failure classes in a compiled archive are guessed from wording. Treat them as a first sort.
          </p>
        )}
      </section>

      <div className="spread">
        <section className="index" aria-label="Entries" ref={index}>
          <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
            <label className="wide">
              Filter
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="cold start, HTTP 546, locks"
              />
            </label>
            <label>
              Period
              <select value={period} onChange={(e) => setPeriod(e.target.value)}>
                <option value="">All of 2026</option>
                {periods.map((p) => (
                  <option key={p} value={p}>
                    {p.includes("Q") ? p.replace("2026-", "") : monthOf(p)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Stack
              <select value={stack} onChange={(e) => setStack(e.target.value)}>
                <option value="">Any</option>
                {stacks.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          </form>
          <p className="result-line" role="status">
            {shown.length} of {bundle.entries.length} entries
            {mode && `, ${laneFor(mode, guessed)}`}
            {filtered && (
              <button type="button" className="text-button" onClick={clear}>
                Clear filters
              </button>
            )}
          </p>
          {shown.length === 0 ? (
            <p className="empty">
              Nothing in this archive matches. Try fewer words, or describe the problem under{" "}
              <a href="#/find">Find the page</a>.
            </p>
          ) : (
            <ol className="entries">
              {shown.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    aria-current={selected?.id === e.id || undefined}
                    onClick={() => select(e.id)}
                  >
                    <span className="num">{pageNumber.get(e.id)}</span>
                    <span className="entry-title">{e.title}</span>
                    <span className="entry-meta">
                      {shortDate(e.date)} · {stampFor(e.failure_mode, guessed)}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="detail" ref={detail} tabIndex={-1}>
          {entryId && !requested && (
            <p className="empty">The entry "{entryId}" is not in this archive. Showing the first one.</p>
          )}
          {selected ? (
            <Autopsy
              entry={selected}
              guessed={guessed}
              key={selected.id}
              page={pageNumber.get(selected.id)!}
              closest={closestEntries(bundle, selected, vectors)}
              onSelect={select}
            />
          ) : (
            <p className="empty">Pick an entry to read it.</p>
          )}
          <button
            type="button"
            className="text-button to-index"
            onClick={() => index.current?.scrollIntoView()}
          >
            Back to the list
          </button>
        </div>
      </div>
    </>
  );
}
