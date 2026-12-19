import type { Note } from "./storage";

export type NoteDateField = "updatedAt" | "createdAt" | "deletedAt";
export type NotesGroup = { key: string; title: string; data: Note[] };

const startOfDay = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

const timeLabel = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/**
 * Apple-Notes-style list date: time today, "Yesterday", weekday within the
 * last week, otherwise "MMM d" this year / "MMM d, yyyy" before that.
 */
export function formatNoteListDate(ts: number, now: number = Date.now()): string {
  const date = new Date(ts);
  const todayStart = startOfDay(new Date(now));
  const dayStart = startOfDay(date);
  const daysAgo = Math.round((todayStart - dayStart) / 86_400_000);
  if (daysAgo <= 0) return timeLabel(ts);
  if (daysAgo === 1) return "Yesterday";
  if (daysAgo < 7) return date.toLocaleDateString([], { weekday: "short" });
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" as const }),
  });
}

/**
 * Group notes like Apple Notes: Today, Yesterday, Previous 7 Days,
 * Previous 30 Days, then one section per month. `title` sort stays flat
 * (single section with an empty title the list renders without a header).
 * Future timestamps clamp into Today.
 */
export function groupNotesByDate(
  notes: Note[],
  opts: { now?: number; field?: NoteDateField; sort?: "updated" | "title" | "created" } = {},
): NotesGroup[] {
  if (notes.length === 0) return [];
  if (opts.sort === "title") {
    return [{ key: "all", title: "", data: [...notes] }];
  }
  const now = opts.now ?? Date.now();
  const field = opts.field ?? "updatedAt";
  const tsOf = (note: Note) => note[field] ?? note.updatedAt;
  const todayStart = startOfDay(new Date(now));
  const yesterdayStart = todayStart - 86_400_000;
  const weekStart = todayStart - 6 * 86_400_000;
  const monthStart = todayStart - 29 * 86_400_000;

  const buckets: NotesGroup[] = [];
  const byMonth = new Map<string, NotesGroup>();
  const sorted = [...notes].sort((a, b) => tsOf(b) - tsOf(a));
  const orderedKeys = [
    "today",
    "yesterday",
    "previous7",
    "previous30",
  ] as const;
  const fixedTitles: Record<string, string> = {
    today: "Today",
    yesterday: "Yesterday",
    previous7: "Previous 7 Days",
    previous30: "Previous 30 Days",
  };
  const fixed = new Map<string, Note[]>();
  for (const note of sorted) {
    const ts = tsOf(note);
    let key: string;
    if (ts >= yesterdayStart && ts < todayStart) key = "yesterday";
    else if (ts >= todayStart) key = "today";
    else if (ts >= weekStart) key = "previous7";
    else if (ts >= monthStart) key = "previous30";
    else {
      const d = new Date(ts);
      key = `month-${d.getFullYear()}-${d.getMonth()}`;
      let month = byMonth.get(key);
      if (!month) {
        month = {
          key,
          title: d.toLocaleDateString([], { month: "long", year: "numeric" }),
          data: [],
        };
        byMonth.set(key, month);
      }
      month.data.push(note);
      continue;
    }
    const list = fixed.get(key) ?? [];
    list.push(note);
    fixed.set(key, list);
  }
  for (const key of orderedKeys) {
    const data = fixed.get(key);
    if (data?.length) buckets.push({ key, title: fixedTitles[key], data });
  }
  return [...buckets, ...byMonth.values()].filter((b) => b.data.length > 0);
}
