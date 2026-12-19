import { plainTextBody } from "./richText";
import type { Note } from "./storage";

/**
 * Multi-word AND search: every whitespace-separated token must appear
 * somewhere in the note (title, plain body text, tags, or attachment
 * filenames / extracted PDF text). Deleted notes never match.
 */
export function searchNotes(notes: Note[], query: string): Note[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  return notes.filter((note) => {
    if (note.deleted) return false;
    const haystack = [
      note.title,
      plainTextBody(note.body),
      ...note.tags,
      ...(note.attachments ?? []).flatMap((a) => [a.fileName, a.extractedText ?? ""]),
    ]
      .join("\n")
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
