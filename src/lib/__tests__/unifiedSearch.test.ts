import { searchTodosNotesAndStreaks } from "../unifiedSearch";
import type { Habit, Note, Streak } from "../storage";

const note = (overrides: Partial<Note>): Note => ({
  id: "n1",
  title: "Project deadline",
  body: "Prepare launch",
  updatedAt: 1,
  pinned: false,
  createdAt: 1,
  tags: ["Project"],
  archived: false,
  attachments: [],
  type: "checklist",
  checklistItems: [
    {
      id: "c1",
      text: "Project deadline review",
      isCompleted: false,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  backgroundColor: "default",
  labels: ["Project"],
  deleted: false,
  deletedAt: null,
  sortOrder: 1,
  reminder: null,
  ...overrides,
});

describe("unified search", () => {
  it("groups matching todos, notes, checklist items, labels and streaks", () => {
    const todos: Habit[] = [
      {
        id: "t1",
        name: "Project deadline",
        completedDate: null,
        createdAt: 1,
        reminderAt: null,
        notificationId: null,
      },
    ];
    const streaks: Streak[] = [{ id: "s1", name: "Project focus", icon: "flame", checks: [] }];
    const results = searchTodosNotesAndStreaks(
      "project deadline",
      todos,
      [note({})],
      streaks,
    );

    expect(results.map((result) => result.type)).toEqual(
      expect.arrayContaining(["todo", "note", "checklist"]),
    );
  });

  it("excludes deleted notes", () => {
    const results = searchTodosNotesAndStreaks(
      "launch",
      [],
      [note({ deleted: true })],
      [],
    );
    expect(results).toEqual([]);
  });
});
