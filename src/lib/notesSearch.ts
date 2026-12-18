import type { Note } from "./storage";

export function searchNotes(notes: Note[], query: string): Note[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return notes.filter((note) => {
    if (note.deleted) return false;
    return [note.title, note.body, ...note.tags].some((value) =>
      value.toLowerCase().includes(needle),
    );
  });
}
