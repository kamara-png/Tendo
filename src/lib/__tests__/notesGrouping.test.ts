import { Ionicons } from "@expo/vector-icons";
import { NOTE_ICONS } from "../../components/notes/NoteIcon";
import {
  checklistProgress,
  plainTextBody,
  toggleTaskAtLine,
} from "../richText";
import {
  formatNoteListDate,
  groupNotesByDate,
} from "../notesGrouping";
import { searchNotes } from "../notesSearch";
import type { Note } from "../storage";

const note = (over: Partial<Note>): Note => ({
  id: "n",
  title: "",
  body: "",
  updatedAt: 0,
  pinned: false,
  createdAt: 0,
  tags: [],
  archived: false,
  attachments: [],
  type: "text",
  checklistItems: [],
  backgroundColor: "default",
  labels: [],
  deleted: false,
  deletedAt: null,
  sortOrder: 0,
  reminder: null,
  ...over,
});

const NOW = new Date(2026, 11, 19, 12, 0, 0).getTime(); // Sat Dec 19 2026, noon
const daysAgo = (d: number, h = 9) => {
  const date = new Date(NOW);
  date.setDate(date.getDate() - d);
  date.setHours(h, 0, 0, 0);
  return date.getTime();
};

describe("formatNoteListDate", () => {
  const timeOf = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  it("shows the time today", () => {
    expect(formatNoteListDate(daysAgo(0, 8), NOW)).toBe(timeOf(daysAgo(0, 8)));
  });
  it("shows Yesterday", () => {
    expect(formatNoteListDate(daysAgo(1), NOW)).toBe("Yesterday");
  });
  it("shows the weekday within a week", () => {
    expect(formatNoteListDate(daysAgo(3), NOW)).toBe(
      new Date(daysAgo(3)).toLocaleDateString([], { weekday: "short" }),
    );
  });
  it("shows MMM d this year and adds the year before", () => {
    const md = (ts: number, year: boolean) =>
      new Date(ts).toLocaleDateString([], {
        month: "short",
        day: "numeric",
        ...(year ? { year: "numeric" as const } : {}),
      });
    expect(formatNoteListDate(daysAgo(30), NOW)).toBe(md(daysAgo(30), false));
    const lastYear = new Date(2025, 0, 5, 9).getTime();
    expect(formatNoteListDate(lastYear, NOW)).toBe(md(lastYear, true));
  });
  it("clamps future timestamps to today", () => {
    expect(formatNoteListDate(NOW + 3_600_000, NOW)).toBe(timeOf(NOW + 3_600_000));
  });
});

describe("groupNotesByDate", () => {
  const notes = [
    note({ id: "today", updatedAt: daysAgo(0) }),
    note({ id: "yesterday", updatedAt: daysAgo(1) }),
    note({ id: "week", updatedAt: daysAgo(3) }),
    note({ id: "month", updatedAt: daysAgo(20) }),
    note({ id: "older", updatedAt: daysAgo(60) }),
    note({ id: "older2", updatedAt: daysAgo(70) }),
  ];
  it("groups Today/Yesterday/7/30/months in order", () => {
    const groups = groupNotesByDate(notes, { now: NOW });
    expect(groups.map((g) => g.key)).toEqual([
      "today",
      "yesterday",
      "previous7",
      "previous30",
      expect.stringMatching(/^month-/),
    ]);
    expect(groups[0].data.map((n) => n.id)).toEqual(["today"]);
    expect(groups[4].data.map((n) => n.id)).toEqual(["older", "older2"]);
  });
  it("keeps title sort flat with no header", () => {
    const groups = groupNotesByDate(notes, { now: NOW, sort: "title" });
    expect(groups).toHaveLength(1);
    expect(groups[0].title).toBe("");
    expect(groups[0].data).toHaveLength(notes.length);
  });
  it("groups trash by deletedAt", () => {
    const trashed = [
      note({ id: "t", updatedAt: daysAgo(90), deletedAt: daysAgo(0) }),
    ];
    const groups = groupNotesByDate(trashed, {
      now: NOW,
      field: "deletedAt",
    });
    expect(groups[0].key).toBe("today");
  });
  it("returns [] for no notes", () => {
    expect(groupNotesByDate([], { now: NOW })).toEqual([]);
  });
});

describe("checklist helpers", () => {
  const body = "# Plan\n- [ ] first\n  - [x] **done** item\nplain";
  it("toggles a task on its line, preserving indent and marks", () => {
    expect(toggleTaskAtLine(body, 1)).toContain("- [x] first");
    expect(toggleTaskAtLine(body, 2)).toContain("- [ ] **done** item");
    expect(toggleTaskAtLine(toggleTaskAtLine(body, 1), 1)).toBe(body);
  });
  it("leaves non-task and out-of-range lines unchanged", () => {
    expect(toggleTaskAtLine(body, 0)).toBe(body);
    expect(toggleTaskAtLine(body, 99)).toBe(body);
  });
  it("counts progress", () => {
    expect(checklistProgress(body)).toEqual({ done: 1, total: 2 });
    expect(checklistProgress("")).toEqual({ done: 0, total: 0 });
  });
  it("renders plain share text without markers", () => {
    expect(plainTextBody(body)).toBe(
      "Plan\n- [ ] first\n- [x] done item\nplain",
    );
    expect(plainTextBody("3. **a**\n7. b")).toBe("1. a\n2. b");
  });
});

describe("searchNotes multi-token + attachments", () => {
  const att = {
    id: "a",
    kind: "pdf" as const,
    uri: "notes/n/a.pdf",
    fileName: "invoice-2026.pdf",
    extractedText: "total due 42 euros",
    createdAt: 0,
  };
  const notes = [
    note({ id: "1", title: "Shopping list", body: "milk and **eggs**", tags: ["home"] }),
    note({ id: "2", body: "", attachments: [att] }),
    note({ id: "3", title: "Shopping archived?", body: "milk", deleted: true }),
  ];
  it("requires every token, in any order, across fields", () => {
    expect(searchNotes(notes, "eggs shopping").map((n) => n.id)).toEqual(["1"]);
    expect(searchNotes(notes, "milk missing")).toEqual([]);
    expect(searchNotes(notes, "home")).toEqual([notes[0]]);
  });
  it("matches attachment filename and extracted PDF text", () => {
    expect(searchNotes(notes, "invoice").map((n) => n.id)).toEqual(["2"]);
    expect(searchNotes(notes, "euros").map((n) => n.id)).toEqual(["2"]);
  });
  it("excludes deleted notes", () => {
    expect(searchNotes(notes, "shopping").map((n) => n.id)).toEqual(["1"]);
  });
});

describe("NOTE_ICONS", () => {
  it("every semantic icon resolves to a real Ionicons glyph", () => {
    for (const [name, spec] of Object.entries(NOTE_ICONS)) {
      expect(Ionicons.glyphMap[spec.android]).toBeDefined();
      if (spec.androidActive) {
        expect(Ionicons.glyphMap[spec.androidActive]).toBeDefined();
      }
      expect(spec.ios.length).toBeGreaterThan(0);
      void name;
    }
  });
});
