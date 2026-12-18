import type { Habit, Note, Streak } from "./storage";

export type UnifiedSearchResultType = "todo" | "note" | "checklist" | "label" | "streak";

export type UnifiedSearchResult = {
  id: string;
  type: UnifiedSearchResultType;
  title: string;
  detail: string;
  sourceId: string;
};

const normalize = (value: string) => value.trim().toLowerCase();

export function searchTodosNotesAndStreaks(
  query: string,
  todos: Habit[],
  notes: Note[],
  streaks: Streak[],
): UnifiedSearchResult[] {
  const needle = normalize(query);
  if (!needle) return [];
  const results: UnifiedSearchResult[] = [];

  for (const todo of todos) {
    if (normalize(todo.name).includes(needle)) {
      results.push({
        id: `todo:${todo.id}`,
        type: "todo",
        title: todo.name,
        detail: todo.completedDate ? "Completed" : "Todo",
        sourceId: todo.id,
      });
    }
  }

  for (const note of notes) {
    if (note.deleted) continue;
    const title = note.title.trim() || "Untitled note";
    if (
      normalize(`${title} ${note.body} ${note.attachments.map((a) => a.fileName).join(" ")}`).includes(
        needle,
      )
    ) {
      results.push({
        id: `note:${note.id}`,
        type: "note",
        title,
        detail: note.archived ? "Archived note" : "Note",
        sourceId: note.id,
      });
    }
    for (const item of note.checklistItems) {
      if (normalize(item.text).includes(needle)) {
        results.push({
          id: `checklist:${note.id}:${item.id}`,
          type: "checklist",
          title: item.text,
          detail: item.isCompleted ? "Completed checklist item" : "Checklist item",
          sourceId: note.id,
        });
      }
    }
    for (const label of [...new Set([...note.labels, ...note.tags])]) {
      if (normalize(label).includes(needle)) {
        results.push({
          id: `label:${label}:${note.id}`,
          type: "label",
          title: `#${label}`,
          detail: title,
          sourceId: note.id,
        });
      }
    }
  }

  for (const streak of streaks) {
    if (normalize(streak.name).includes(needle)) {
      results.push({
        id: `streak:${streak.id}`,
        type: "streak",
        title: streak.name,
        detail: "Streak",
        sourceId: streak.id,
      });
    }
  }

  return results;
}
