import { useState, type ChangeEvent, type FormEvent } from "react";
import { buildArchiveFromPublicHandles, type CompileArchiveOutput } from "../ingest.js";
import { ArchiveBundleSchema, type ArchiveBundle } from "../schema.js";

const MAX_WARNINGS = 3;

interface Props {
  onOpen: (bundle: ArchiveBundle, from: "compiled" | "file") => void;
  current: ArchiveBundle;
}

type State =
  | { status: "idle" }
  | { status: "working" }
  | { status: "done"; output: CompileArchiveOutput }
  | { status: "failed"; error: string };

export function BuildView({ onOpen, current }: Props) {
  const [github, setGithub] = useState("");
  const [devto, setDevto] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });

  const compile = async (e: FormEvent) => {
    e.preventDefault();
    setState({ status: "working" });
    try {
      const output = await buildArchiveFromPublicHandles({
        github,
        ...(devto.trim() ? { devto } : {}),
      });
      setState({ status: "done", output });
    } catch (err) {
      setState({ status: "failed", error: err instanceof Error ? err.message : String(err) });
    }
  };

  const openFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      onOpen(ArchiveBundleSchema.parse(JSON.parse(await file.text())), "file");
      setState({ status: "idle" });
    } catch {
      setState({
        status: "failed",
        error: `${file.name} is not a valid archive file. Use a JSON file saved from this page or from the command line tool.`,
      });
    }
  };

  return (
    <div className="build">
      <section>
        <h2>Build your own 2026</h2>
        <p>
          Enter a public GitHub name. This page reads merged pull requests, commits and DEV articles
          from 2026 and keeps the ones with words common in failure reports, so some routine work gets in. It runs here in your
          browser and signs in nowhere.
        </p>
        <form className="build-form" onSubmit={compile}>
          <label>
            GitHub username
            <input required value={github} onChange={(e) => setGithub(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
          <label>
            DEV username (optional)
            <input value={devto} onChange={(e) => setDevto(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
          <button type="submit" disabled={state.status === "working"}>
            {state.status === "working" ? "Reading public records…" : "Compile"}
          </button>
        </form>
        {state.status === "failed" && (
          <p className="bad" role="alert">
            {state.error}
          </p>
        )}
        {state.status === "done" && <Result output={state.output} onOpen={onOpen} />}
      </section>

      <section>
        <h2>Open or save a file</h2>
        <p>An archive is one JSON file. Edit it by hand to add what you expected and what you learned.</p>
        <div className="file-actions">
          <label className="file-button">
            Open an archive file
            <input type="file" accept="application/json,.json" onChange={openFile} />
          </label>
          <button type="button" onClick={() => save(current)}>
            Save the current archive
          </button>
        </div>
      </section>
    </div>
  );
}

function Result({ output, onOpen }: { output: CompileArchiveOutput; onOpen: Props["onOpen"] }) {
  const { bundle, droppedRecords, warnings } = output;
  const routine = droppedRecords.filter((d) => d.reason === "no_failure_signal").length;
  const other = droppedRecords.length - routine;
  return (
    <div className="build-result" role="status">
      <p>
        {bundle.entries.length} entries compiled for {bundle.owner.display_name}.
        {routine > 0 && ` ${routine} routine records left out.`}
        {other > 0 && ` ${other} left out as private, unreadable or not from 2026.`}
      </p>
      {warnings.length > 0 && (
        <ul>
          {warnings.slice(0, MAX_WARNINGS).map((w) => (
            <li key={w}>{w}</li>
          ))}
          {warnings.length > MAX_WARNINGS && (
            <li>And {warnings.length - MAX_WARNINGS} more like these.</li>
          )}
        </ul>
      )}
      <button type="button" onClick={() => onOpen(bundle, "compiled")}>
        Open this archive
      </button>
    </div>
  );
}

function save(bundle: ArchiveBundle) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${bundle.owner.github}-2026.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
