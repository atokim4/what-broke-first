import { useCallback, useRef, useState } from "react";

const EMBED_TIMEOUT_MS = 30_000;

type Embed = (prompt: string) => Promise<number[]>;

export type EmbedderState =
  | { status: "idle" }
  | { status: "loading"; loadedMb: number }
  | { status: "ready"; embed: Embed }
  | { status: "failed"; error: string };

type WorkerMessage =
  | { type: "progress"; loaded: number }
  | { type: "ready" }
  | { type: "failed"; error: string }
  | { type: "vector"; id: number; vector: number[] }
  | { type: "vector-failed"; id: number; error: string };

/** Runs EmbeddingGemma in a worker, started only when the reader asks for it. */
export function useEmbedder(): [EmbedderState, () => void] {
  const [state, setState] = useState<EmbedderState>({ status: "idle" });
  const busy = useRef(false);

  const load = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setState({ status: "loading", loadedMb: 0 });

    const worker = new Worker(new URL("./embed-worker.ts", import.meta.url), { type: "module" });
    const waiting = new Map<number, { resolve: (v: number[]) => void; reject: (e: Error) => void }>();
    let lastId = 0;

    const embed: Embed = (prompt) =>
      new Promise<number[]>((resolve, reject) => {
        const id = ++lastId;
        const timer = setTimeout(() => settle(id)?.reject(new Error("The model took too long")), EMBED_TIMEOUT_MS);
        waiting.set(id, {
          resolve: (v) => (clearTimeout(timer), resolve(v)),
          reject: (e) => (clearTimeout(timer), reject(e)),
        });
        worker.postMessage({ type: "embed", id, text: prompt });
      });
    const settle = (id: number) => {
      const request = waiting.get(id);
      waiting.delete(id);
      return request;
    };
    const fail = (error: string) => {
      busy.current = false;
      worker.terminate();
      for (const id of [...waiting.keys()]) settle(id)!.reject(new Error(error));
      setState({ status: "failed", error });
    };

    worker.addEventListener("error", (e) => fail(e.message || "The worker could not start"));
    worker.addEventListener("message", ({ data: msg }: MessageEvent<WorkerMessage>) => {
      if (msg.type === "progress") {
        setState((s) =>
          s.status === "loading" ? { status: "loading", loadedMb: Math.round(msg.loaded / 1e6) } : s,
        );
      } else if (msg.type === "ready") setState({ status: "ready", embed });
      else if (msg.type === "failed") fail(msg.error);
      else if (msg.type === "vector") settle(msg.id)?.resolve(msg.vector);
      else settle(msg.id)?.reject(new Error(msg.error));
    });
    worker.postMessage({ type: "load" });
  }, []);

  return [state, load];
}
