/* eslint-disable import/first -- jest.mock must be hoisted above imports */
jest.mock("@react-native-async-storage/async-storage", () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      store.delete(key);
    }),
    multiGet: jest.fn(async (keys: string[]) =>
      keys.map((k) => [k, store.get(k) ?? null] as [string, string | null]),
    ),
    multiSet: jest.fn(async (pairs: [string, string][]) => {
      for (const [k, v] of pairs) store.set(k, v);
    }),
  };
});

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  loadNotes,
  loadStreaks,
  STORAGE_KEYS,
} from "../storage";
/* eslint-enable import/first */

const store = (
  AsyncStorage as unknown as { __store: Map<string, string> }
).__store;

beforeEach(() => {
  store.clear();
  jest.clearAllMocks();
});

describe("note migration", () => {
  it("fills defaults for legacy notes", async () => {
    store.set(
      STORAGE_KEYS.notes,
      JSON.stringify([
        { id: "1", title: "Old", body: "text", updatedAt: 100, pinned: true },
      ]),
    );
    const notes = await loadNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0].createdAt).toBe(100);
    expect(notes[0].tags).toEqual([]);
    expect(notes[0].archived).toBe(false);
    expect(notes[0].attachments).toEqual([]);
    expect(notes[0].deleted).toBe(false);
    expect(notes[0].checklistItems).toEqual([]);
    expect(notes[0].backgroundColor).toBe("default");
    expect(notes[0].labels).toEqual([]);
  });

  it("keeps valid attachments and drops malformed ones", async () => {
    store.set(
      STORAGE_KEYS.notes,
      JSON.stringify([
        {
          id: "2",
          title: "",
          body: "",
          updatedAt: 5,
          pinned: false,
          createdAt: 4,
          tags: ["Work", "work"],
          archived: true,
          attachments: [
            {
              id: "a1",
              kind: "pdf",
              uri: "notes/2/a1.pdf",
              fileName: "doc.pdf",
              extractedText: "hello",
              createdAt: 3,
            },
            { id: "bad", kind: "video", uri: "x.mp4", fileName: "x.mp4" },
            { kind: "image", uri: "notes/2/a2.jpg", fileName: "p.jpg" },
          ],
        },
      ]),
    );
    const notes = await loadNotes();
    expect(notes[0].archived).toBe(true);
    expect(notes[0].tags).toEqual(["Work", "work"]);
    expect(notes[0].attachments).toHaveLength(1);
    expect(notes[0].attachments[0].kind).toBe("pdf");
    expect(notes[0].attachments[0].extractedText).toBe("hello");
  });

  it("migrates checklist, lifecycle, color and reminder fields", async () => {
    store.set(
      STORAGE_KEYS.notes,
      JSON.stringify([
        {
          id: "checklist",
          title: "Plan",
          body: "",
          updatedAt: 20,
          pinned: true,
          tags: ["Work"],
          type: "checklist",
          checklistItems: [
            { id: "i1", text: "Ship", isCompleted: true, sortOrder: 1 },
            { id: "i2", text: "Review", isCompleted: false, sortOrder: 0 },
          ],
          backgroundColor: "yellow",
          deleted: true,
          deletedAt: 30,
          reminder: {
            id: "r1",
            scheduledAt: 40,
            notificationId: "n1",
            enabled: true,
          },
        },
      ]),
    );
    const notes = await loadNotes();
    expect(notes[0].type).toBe("checklist");
    expect(notes[0].checklistItems.map((item) => item.text)).toEqual([
      "Review",
      "Ship",
    ]);
    expect(notes[0].backgroundColor).toBe("yellow");
    expect(notes[0].deleted).toBe(true);
    expect(notes[0].deletedAt).toBe(30);
    expect(notes[0].reminder?.notificationId).toBe("n1");
  });
});

describe("streak migration", () => {
  it("defaults legacy streaks to the flame icon", async () => {
    store.set(
      STORAGE_KEYS.streaks,
      JSON.stringify([{ id: "s1", name: "Run", checks: ["2026-01-01"] }]),
    );
    const streaks = await loadStreaks();
    expect(streaks[0].icon).toBe("flame");
  });

  it("keeps a valid icon and falls back on unknown icons", async () => {
    store.set(
      STORAGE_KEYS.streaks,
      JSON.stringify([
        { id: "s2", name: "No weed", icon: "leaf", checks: [] },
        { id: "s3", name: "Mystery", icon: "does-not-exist", checks: [] },
      ]),
    );
    const streaks = await loadStreaks();
    expect(streaks[0].icon).toBe("leaf");
    expect(streaks[1].icon).toBe("flame");
  });
});
