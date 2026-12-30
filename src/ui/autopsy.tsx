import { NO_EXCERPT } from "../ingest.js";
import type { ArchiveEntry, EvidenceLinkKind } from "../schema.js";
import { stampFor, metricText, shortDate, shortSha } from "./format.js";

const LINK_KIND: Record<EvidenceLinkKind, string> = {
  github_repo: "Repository",
  github_commit: "Commit",
  github_pr: "Pull request",
  github_advisory: "Advisory",
  devto_article: "Article",
  live_demo: "Live demo",
};

interface Props {
  entry: ArchiveEntry;
  guessed: boolean;
  page: number;
  closest: Array<{ entry: ArchiveEntry; similarity: number }>;
  onSelect: (id: string) => void;
}

export function Autopsy({ entry, guessed, page, closest, onSelect }: Props) {
  return (
    <article className="autopsy" aria-labelledby="autopsy-title">
      <header>
        <p className="stamp" aria-label={`Failure class: ${stampFor(entry.failure_mode, guessed)}`}>
          {stampFor(entry.failure_mode, guessed)}
        </p>
        <h2 id="autopsy-title">{entry.title}</h2>
        <p className="provenance">
          Page {page} · {shortDate(entry.date)} 2026
          {entry.repo && ` · ${entry.repo}`}
          {entry.commit_sha && ` @ ${shortSha(entry.commit_sha)}`}
        </p>
      </header>

      <div className="findings">
        <section>
          <h3>What I expected</h3>
          <p>{entry.hypothesis}</p>
        </section>
        <section className="broke">
          <h3>{guessed ? "What the record says" : "What broke"}</h3>
          <p>{entry.what_broke}</p>
        </section>
        <section>
          <h3>What changed</h3>
          <p>{entry.fix_summary}</p>
        </section>
        {entry.verified_metrics.length > 0 && (
          <section>
            <h3>Measured</h3>
            <table>
              <tbody>
                {entry.verified_metrics.map((m, i) => (
                  <tr key={i}>
                    <th scope="row">{m.label}</th>
                    <td>{metricText(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>

      <Excerpt entry={entry} />

      <section className="limits">
        <h3>What this does not show</h3>
        <p>{entry.honest_limits}</p>
      </section>

      <div className="trail">
        <section>
          <h3>Check it yourself</h3>
          <ul className="links">
            {entry.evidence_links.map((l, i) => (
              <li key={i}>
                <span>{LINK_KIND[l.kind]}</span>
                <a href={l.url} target="_blank" rel="noreferrer">
                  {l.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
        {closest.length > 0 && (
          <section>
            <h3>Closest failures</h3>
            <ul className="links">
              {closest.map((c) => (
                <li key={c.entry.id}>
                  <span title="Cosine similarity of the EmbeddingGemma vectors">
                    {c.similarity.toFixed(2)}
                  </span>
                  <button type="button" className="text-button" onClick={() => onSelect(c.entry.id)}>
                    {c.entry.title}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </article>
  );
}

function Excerpt({ entry }: { entry: ArchiveEntry }) {
  if (entry.diff_excerpt === NO_EXCERPT) return null;
  const source = entry.excerpt_source;
  const isDiff = source ? source.kind === "commit_diff" : /^[+-]/m.test(entry.diff_excerpt);
  const isProse = source?.path.endsWith(".md");
  return (
    <section className="excerpt">
      <h3>From the public repository</h3>
      {source && (
        <a className="path" href={source.url} target="_blank" rel="noreferrer">
          {source.path}
        </a>
      )}
      <pre className={isProse ? "prose" : undefined} tabIndex={0} aria-label="Code excerpt">
        <code>
          {entry.diff_excerpt.split("\n").map((line, i) => (
            <span
              key={i}
              className={
                isDiff && line.startsWith("+") ? "added" : isDiff && line.startsWith("-") ? "removed" : undefined
              }
            >
              {line || " "}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
    </section>
  );
}
