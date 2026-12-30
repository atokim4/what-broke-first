import { cosineSimilarity } from "../search.js";
import type { ArchiveBundle, ArchiveEntry } from "../schema.js";
import { unpackVectorFile, type StoredVectors, type VectorFile } from "../vector-file.js";

export async function fetchStoredVectors(): Promise<StoredVectors> {
  const res = await fetch("/archive-embeddings.json");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return unpackVectorFile((await res.json()) as VectorFile);
}

export function closestEntries(
  bundle: ArchiveBundle,
  entry: ArchiveEntry,
  vectors: StoredVectors | null,
  limit = 3,
): Array<{ entry: ArchiveEntry; similarity: number }> {
  const own = vectors?.entries[entry.id];
  if (!vectors || !own) return [];
  return bundle.entries
    .filter((e) => e.id !== entry.id && vectors.entries[e.id])
    .map((e) => ({ entry: e, similarity: cosineSimilarity(own, vectors.entries[e.id]!) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}
