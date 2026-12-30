import type { ArchiveVectors } from "./find.js";

/** public/archive-embeddings.json. Vectors are 8-bit, base64; cosine similarity ignores their scale. */
export interface VectorFile {
  model: string;
  revision: string;
  dimensions: number;
  entries: Record<string, { sha256: string; vector: string; passages: string[] }>;
  questions: Record<string, string>;
}

export interface StoredVectors extends ArchiveVectors {
  questions: Record<string, ArrayLike<number>>;
}

export function packVector(vector: readonly number[]): string {
  const peak = Math.max(...vector.map(Math.abs)) || 1;
  const bytes = Int8Array.from(vector, (x) => Math.round((x / peak) * 127));
  return btoa(String.fromCharCode(...new Uint8Array(bytes.buffer)));
}

export function unpackVector(packed: string): Int8Array {
  return new Int8Array(Uint8Array.from(atob(packed), (c) => c.charCodeAt(0)).buffer);
}

const mapValues = <A, B>(record: Record<string, A>, fn: (value: A) => B): Record<string, B> =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, fn(value)]));

export function unpackVectorFile(file: VectorFile): StoredVectors {
  return {
    entries: mapValues(file.entries, (e) => unpackVector(e.vector)),
    passages: mapValues(file.entries, (e) => e.passages.map(unpackVector)),
    questions: mapValues(file.questions, unpackVector),
  };
}
