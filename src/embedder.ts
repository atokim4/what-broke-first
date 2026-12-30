import { AutoModel, AutoTokenizer, env } from "@huggingface/transformers";
import { EMBEDDING_GEMMA_MODEL_ID } from "./search.js";

/** Pinned so stored entry vectors and live query vectors always come from the same weights. */
export const EMBEDDING_MODEL_REVISION =
  "5090578d9565bb06545b4552f76e6bc2c93e4a66";
export const EMBEDDING_DTYPE = "q4";
/** The plain q4 file needs GatherBlockQuantized, which the browser's WebAssembly runtime lacks. */
export const EMBEDDING_MODEL_FILE = "model_no_gather";

export interface LoadEmbedderOptions {
  device: "cpu" | "wasm";
  cacheDir?: string;
  onProgress?: (info: { file: string; loaded: number; total: number }) => void;
}

/** Loads EmbeddingGemma once and returns a function from prompt text to a unit-length vector. */
export async function loadEmbedder(
  options: LoadEmbedderOptions,
): Promise<(text: string) => Promise<number[]>> {
  if (options.cacheDir) env.cacheDir = options.cacheDir;
  const common = { revision: EMBEDDING_MODEL_REVISION };
  const [tokenizer, model] = await Promise.all([
    AutoTokenizer.from_pretrained(EMBEDDING_GEMMA_MODEL_ID, common),
    AutoModel.from_pretrained(EMBEDDING_GEMMA_MODEL_ID, {
      ...common,
      dtype: EMBEDDING_DTYPE,
      model_file_name: EMBEDDING_MODEL_FILE,
      device: options.device,
      // Without these the runtime keeps a second, repacked copy of the weights
      session_options: {
        enableCpuMemArena: false,
        enableMemPattern: false,
        extra: { session: { disable_prepacking: "1" } },
      },
      progress_callback: (p: {
        status: string;
        file?: string;
        loaded?: number;
        total?: number;
      }) => {
        if (p.status === "progress" && p.file && p.total) {
          options.onProgress?.({
            file: p.file,
            loaded: p.loaded ?? 0,
            total: p.total,
          });
        }
      },
    }),
  ]);

  return async (text) => {
    const inputs = await tokenizer([text], { padding: true, truncation: true });
    const output = await model(inputs);
    const vector = Array.from(output.sentence_embedding.data as Float32Array);
    const norm = Math.hypot(...vector);
    return vector.map((x) => x / norm);
  };
}
