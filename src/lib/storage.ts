import AsyncStorage from "@react-native-async-storage/async-storage";
import { todayKey } from "./dates";
import {
  DEFAULT_STREAK_ICON,
  isStreakIconKey,
  type StreakIconKey,
} from "./streakIcons";

export const STORAGE_KEYS = {
  habits: "habits",
  notes: "notes",
  streaks: "streaks",
  settings: "settings",
  theme: "theme",
  accent: "accent",
  themeStyle: "themeStyle",
  notesSchemaVersion: "notesSchemaVersion",
  notesLayout: "notesLayout",
  openNoteId: "openNoteId",
} as const;

export const NOTES_SCHEMA_VERSION = 2;

export type ChecklistItem = {
  id: string;
  text: string;
  isCompleted: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
};

export type NoteReminder = {
  id: string;
  scheduledAt: number;
  notificationId: string | null;
  enabled: boolean;
};

export type Habit = {
  id: string;
  name: string;
  /** Date (YYYY-MM-DD) the task was completed, or null while pending. */
  completedDate: string | null;
  createdAt: number;
  reminderAt: number | null;
  notificationId: string | null;
};

/**
 * A file attached to a note. Binaries live on disk under the app's document
 * directory — `uri` is always a path RELATIVE to that directory (never
 * absolute, never base64) so the JSON blob in AsyncStorage stays small and
 * portable across installs.
 */
export type NoteAttachment = {
  id: string;
  kind: "image" | "pdf";
  /** Relative path, e.g. "notes/<noteId>/<attachmentId>.jpg". */
  uri: string;
  fileName: string;
  mimeType?: string;
  sizeBytes?: number;
  /** Images only. */
  width?: number;
  height?: number;
  /** PDFs only: approximate page count from the file. */
  pageCount?: number;
  /** PDFs only: best-effort extracted text (capped), "" when none found. */
  extractedText?: string;
  createdAt: number;
};

export type Note = {
  id: string;
  title: string;
  body: string;
  updatedAt: number;
  /** Pinned notes float to the top of the list. */
  pinned: boolean;
  createdAt: number;
  tags: string[];
  /** Archived notes are hidden from the main list. */
  archived: boolean;
  attachments: NoteAttachment[];
  type: "text" | "checklist";
  checklistItems: ChecklistItem[];
  backgroundColor: string;
  labels: string[];
  deleted: boolean;
  deletedAt: number | null;
  sortOrder: number;
  reminder: NoteReminder | null;
};

export type { StreakIconKey };

export type Streak = {
  id: string;
  name: string;
  /** Selectable icon shown for this streak (see streakIcons.ts). */
  icon: StreakIconKey;
  checks: string[];
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;

const asNumber = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

/**
 * Validate and normalise a stored/imported habit. Returns null for entries that
 * are too malformed to be usable (missing id/name), so a bad backup can never
 * crash a list. `completedDate` is preserved; the legacy boolean is only a
 * fallback for very old data.
 */
const migrateHabit = (raw: unknown): Habit | null => {
  const r = asRecord(raw);
  if (!r || typeof r.id !== "string" || typeof r.name !== "string") return null;
  return {
    id: r.id,
    name: r.name,
    completedDate:
      typeof r.completedDate === "string"
        ? r.completedDate
        : r.completed === true
          ? todayKey()
          : null,
    createdAt: asNumber(r.createdAt, Date.now()),
    reminderAt: typeof r.reminderAt === "number" ? r.reminderAt : null,
    notificationId:
      typeof r.notificationId === "string" ? r.notificationId : null,
  };
};

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const migrateAttachment = (raw: unknown): NoteAttachment | null => {
  const r = asRecord(raw);
  if (!r || typeof r.id !== "string" || r.id.length === 0) return null;
  if (r.kind !== "image" && r.kind !== "pdf") return null;
  if (typeof r.uri !== "string" || r.uri.length === 0) return null;
  if (typeof r.fileName !== "string") return null;
  return {
    id: r.id,
    kind: r.kind,
    uri: r.uri,
    fileName: r.fileName,
    mimeType: optionalString(r.mimeType),
    sizeBytes: optionalNumber(r.sizeBytes),
    width: optionalNumber(r.width),
    height: optionalNumber(r.height),
    pageCount: optionalNumber(r.pageCount),
    extractedText:
      typeof r.extractedText === "string"
        ? r.extractedText.slice(0, 100_000)
        : undefined,
    createdAt: asNumber(r.createdAt, Date.now()),
  };
};

const migrateNote = (raw: unknown): Note | null => {
  const r = asRecord(raw);
  if (!r || typeof r.id !== "string") return null;
  const updatedAt = asNumber(r.updatedAt, Date.now());
  const checklistItems = Array.isArray(r.checklistItems)
    ? r.checklistItems
        .map((rawItem, index): ChecklistItem | null => {
          const item = asRecord(rawItem);
          if (!item || typeof item.id !== "string" || typeof item.text !== "string") {
            return null;
          }
          const itemUpdatedAt = asNumber(item.updatedAt, updatedAt);
          return {
            id: item.id,
            text: item.text,
            isCompleted: item.isCompleted === true,
            sortOrder: asNumber(item.sortOrder, index),
            createdAt: asNumber(item.createdAt, itemUpdatedAt),
            updatedAt: itemUpdatedAt,
          };
        })
        .filter((item): item is ChecklistItem => item !== null)
        .sort((a, b) => a.sortOrder - b.sortOrder)
    : [];
  const reminderRaw = asRecord(r.reminder);
  const reminder =
    reminderRaw && typeof reminderRaw.id === "string"
      ? {
          id: reminderRaw.id,
          scheduledAt: asNumber(reminderRaw.scheduledAt, 0),
          notificationId:
            typeof reminderRaw.notificationId === "string"
              ? reminderRaw.notificationId
              : null,
          enabled: reminderRaw.enabled !== false,
        }
      : null;
  const tags = asStringArray(r.tags)
    .concat(asStringArray(r.labels))
    .filter((tag, index, all) => all.indexOf(tag) === index)
    .slice(0, 12);
  return {
    id: r.id,
    title: typeof r.title === "string" ? r.title : "",
    body: typeof r.body === "string" ? r.body : "",
    updatedAt,
    pinned: r.pinned === true,
    createdAt: asNumber(r.createdAt, updatedAt),
    tags,
    archived: r.archived === true,
    attachments: Array.isArray(r.attachments)
      ? r.attachments
          .map(migrateAttachment)
          .filter((a): a is NoteAttachment => a !== null)
      : [],
    type: r.type === "checklist" ? "checklist" : "text",
    checklistItems,
    backgroundColor:
      typeof r.backgroundColor === "string" ? r.backgroundColor : "default",
    labels: tags,
    deleted: r.deleted === true,
    deletedAt:
      typeof r.deletedAt === "number" && Number.isFinite(r.deletedAt)
        ? r.deletedAt
        : null,
    sortOrder: asNumber(r.sortOrder, asNumber(r.createdAt, updatedAt)),
    reminder,
  };
};

const migrateStreak = (raw: unknown): Streak | null => {
  const r = asRecord(raw);
  if (!r || typeof r.id !== "string" || typeof r.name !== "string") return null;
  return {
    id: r.id,
    name: r.name,
    icon: isStreakIconKey(r.icon) ? r.icon : DEFAULT_STREAK_ICON,
    checks: asStringArray(r.checks),
  };
};

export async function loadHabits(options?: {
  throwOnError?: boolean;
}): Promise<Habit[]> {
  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEYS.habits);
    if (!stored) return [];
    const parsed = JSON.parse(stored) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(migrateHabit)
      .filter((habit): habit is Habit => habit !== null);
  } catch (error) {
    console.error("Failed to load habits", error);
    if (options?.throwOnError) throw error;
    return [];
  }
}

export async function saveHabits(habits: Habit[]): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEYS.habits, JSON.stringify(habits));
  } catch (error) {
    console.error("Failed to save habits", error);
  }
}

export async function loadNotes(options?: {
  throwOnError?: boolean;
}): Promise<Note[]> {
  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEYS.notes);
    if (!stored) return [];
    const parsed = JSON.parse(stored) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(migrateNote)
      .filter((note): note is Note => note !== null);
  } catch (error) {
    console.error("Failed to load notes", error);
    if (options?.throwOnError) throw error;
    return [];
  }
}

/**
 * Notes are written with the full-array rewrite like everything else, but
 * failures are THROWN here: the editor's save pill must never claim "Saved"
 * for a write that did not land (attachments make the blob bigger, quota
 * failures are a real possibility). Callers handle the rejection.
 */
export async function saveNotes(notes: Note[]): Promise<void> {
  await AsyncStorage.setItem(
    STORAGE_KEYS.notesSchemaVersion,
    String(NOTES_SCHEMA_VERSION),
  );
  await AsyncStorage.setItem(STORAGE_KEYS.notes, JSON.stringify(notes));
}

export async function loadStreaks(options?: {
  throwOnError?: boolean;
}): Promise<Streak[]> {
  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEYS.streaks);
    if (!stored) return [];
    const parsed = JSON.parse(stored) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(migrateStreak)
      .filter((streak): streak is Streak => streak !== null);
  } catch (error) {
    console.error("Failed to load streaks", error);
    if (options?.throwOnError) throw error;
    return [];
  }
}

export async function saveStreaks(streaks: Streak[]): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEYS.streaks, JSON.stringify(streaks));
  } catch (error) {
    console.error("Failed to save streaks", error);
  }
}

type StorageListener = () => void;

const storageListeners = new Set<StorageListener>();

/**
 * Subscribe to out-of-band data changes (e.g. Settings clearing or importing
 * data) so a mounted screen can reload instead of re-saving stale state.
 */
export function subscribeStorageChanges(listener: StorageListener): () => void {
  storageListeners.add(listener);
  return () => {
    storageListeners.delete(listener);
  };
}

/** Notify listeners that stored data changed outside their own state updates. */
export function notifyStorageChanged(): void {
  for (const listener of storageListeners) listener();
}
