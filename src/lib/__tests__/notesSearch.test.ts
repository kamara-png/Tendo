import { searchNotes } from "../notesSearch";
import type { Note } from "../storage";

const makeNote = (overrides: Partial<Note>): Note => ({
  id: "n1",
  title: "Weekend plan",
  body: "Walk by the water",
  updatedAt: 1,
  pinned: false,
  createdAt: 1,
  tags: ["travel"],
  archived: false,
  attachments: [],
  type: "text",
  checklistItems: [],
  backgroundColor: "default",
  labels: ["travel"],
  deleted: false,
  deletedAt: null,
  sortOrder: 1,
  reminder: null,
  ...overrides,
});

describe("searchNotes", () => {
  it("matches titles, body and tags without case sensitivity", () => {
    expect(searchNotes([makeNote({})], " WATER ")).toHaveLength(1);
    expect(searchNotes([makeNote({})], "TRAVEL")).toHaveLength(1);
  });

  it("excludes trashed notes and empty queries", () => {
    expect(searchNotes([makeNote({ deleted: true })], "weekend")).toEqual([]);
    expect(searchNotes([makeNote({})], "  ")).toEqual([]);
  });
});
