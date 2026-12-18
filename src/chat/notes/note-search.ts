import { Bm25Index } from "../docs/bm25";
import { listNotes } from "./note-storage";
import type { StoredNote } from "./note-storage";

export type NoteSearchResult = {
  note: StoredNote;
  /** BM25 score (higher = more relevant). */
  score: number;
};

function normalize(text: string) {
  return text.normalize("NFKC").replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/[\u064B-\u065F]/g, "").replace(/[\u200c_-]/g, " ");
}

/**
 * BM25-searches the saved notes. The title is repeated so title hits
 * outrank plain body mentions.
 */
export async function searchNotes(
  query: string,
  limit = 5,
): Promise<NoteSearchResult[]> {
  const trimmedQuery = normalize(query).trim();

  if (!trimmedQuery) {
    return [];
  }

  const notes = await listNotes();

  if (notes.length === 0) {
    return [];
  }

  const byFile = new Map(notes.map(note => [note.file, note]));
  const index = new Bm25Index();

  for (const note of notes) {
    index.addDocument(
      note.file,
      normalize([note.title, note.title, note.file.replace(/\.md$/i, ""), note.body].join("\n")),
    );
  }

  return index
    .search(trimmedQuery, limit)
    .map(({ id, score }) => ({
      note: byFile.get(id)!,
      score,
    }));
}
