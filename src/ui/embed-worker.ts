import { env } from "@huggingface/transformers";
import runtimeUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { loadEmbedder } from "../embedder.js";

// The default is a public CDN; serving the runtime from here keeps the page free of third-party scripts
env.backends.onnx.wasm!.wasmPaths = {
  mjs: new URL(runtimeUrl, self.location.href).href,
  wasm: new URL(wasmUrl, self.location.href).href,
};

type Request = { type: "load" } | { type: "embed"; id: number; text: string };

const post = (message: unknown) => self.postMessage(message);
let embed: ((text: string) => Promise<number[]>) | undefined;

self.addEventListener("message", async (event: MessageEvent<Request>) => {
  const request = event.data;
  if (request.type === "load") {
    try {
      const files = new Map<string, { loaded: number; total: number }>();
      embed = await loadEmbedder({
        device: "wasm",
        onProgress: ({ file, loaded, total }) => {
          files.set(file, { loaded, total });
          let done = 0;
          for (const f of files.values()) done += f.loaded;
          post({ type: "progress", loaded: done });
        },
      });
      post({ type: "ready" });
    } catch (err) {
      post({ type: "failed", error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  try {
    if (!embed) throw new Error("The model is not loaded");
    post({ type: "vector", id: request.id, vector: await embed(request.text) });
  } catch (err) {
    post({ type: "vector-failed", id: request.id, error: err instanceof Error ? err.message : String(err) });
  }
});
