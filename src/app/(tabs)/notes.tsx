import { useFocusEffect, useRouter } from "expo-router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Alert,
  AppState,
  BackHandler,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputSelectionChangeEventData,
  type ViewStyle,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import NotesHome from "../../components/notes/NotesHome";
import NotesList, { type BulkAction, type NotesSection } from "../../components/notes/NotesList";
import NoteIcon from "../../components/notes/NoteIcon";
import NoteActionsMenu from "../../components/notes/NoteActionsMenu";
import { successFeedback, tapFeedback } from "../../lib/haptics";
import {
  AttachmentError,
  absoluteUri,
  copyAttachmentsForDuplicate,
  deleteAttachmentFile,
  deleteNoteFiles,
  humanSize,
  openAttachment,
  pickImageAttachment,
  pickPdfAttachment,
} from "../../lib/noteAttachments";
import {
  BodyHistory,
  blockStateForSelection,
  clearInlineFormatting,
  closeMarkAtCursor,
  indentLines,
  marksAt,
  marksForSelection,
  parseBlockLine,
  plainTextBody,
  shortcutAction,
  toggleBlock,
  toggleInlineSelection,
  toggleTaskAtLine,
  tokenizeInline,
  transformTextChange,
  type BlockToggleKind,
  type InlineMark,
  type InlineSegment,
  type TextSelection,
} from "../../lib/richText";
import { readSettings } from "../../lib/settings";
import { groupNotesByDate } from "../../lib/notesGrouping";
import { searchNotes } from "../../lib/notesSearch";
import {
  loadNotes,
  saveNotes,
  STORAGE_KEYS,
  subscribeStorageChanges,
  type Note,
  type NoteAttachment,
} from "../../lib/storage";
import { sizes } from "../../styles/styles";
import { useAppTheme } from "../../theme";

const formatDate = (ts: number) =>
  new Date(ts).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** Empty drafts (no text, no files) are never written to storage. */
const hasContent = (note: Note) =>
  note.title.trim().length > 0 ||
  note.body.trim().length > 0 ||
  (note.attachments?.length ?? 0) > 0;

const wordCount = (text: string) =>
  text.trim() === "" ? 0 : text.trim().split(/\s+/).length;

const parseTags = (text: string): string[] => {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of text.split(",")) {
    const tag = raw.trim().toLowerCase();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }
  return tags.slice(0, 12);
};

/** Wait this long after the last keystroke before writing to storage. */
const AUTOSAVE_DELAY_MS = 600;

type SaveStatus = "saved" | "pending" | "saving" | "error";
type SortMode = "updated" | "title" | "created";
type ListMode = "all" | "pinned" | "archive" | "trash" | "tag" | "search";

const SORT_OPTIONS: { key: SortMode; label: string }[] = [
  { key: "updated", label: "Recent" },
  { key: "title", label: "Title" },
  { key: "created", label: "Created" },
];

/** One toolbar tap target; active state comes from the caller, derived from the selection. */
function ToolbarButton(props: {
  buttonStyle: StyleProp<ViewStyle>;
  activeStyle: StyleProp<ViewStyle>;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      style={[
        props.buttonStyle,
        props.active && props.activeStyle,
        props.disabled && { opacity: 0.35 },
      ]}
      onPress={props.onPress}
      disabled={props.disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{
        selected: !!props.active,
        disabled: !!props.disabled,
      }}
    >
      {props.children}
    </Pressable>
  );
}

export default function NotesScreen() {
  const { colors, styles } = useAppTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [notes, setNotes] = useState<Note[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menuNoteId, setMenuNoteId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [autofocusTitle, setAutofocusTitle] = useState(false);
  const [listMode, setListMode] = useState<ListMode | null>(null);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("updated");
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [preview, setPreview] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [fullscreen, setFullscreen] = useState<NoteAttachment | null>(null);
  const [tagsText, setTagsText] = useState("");
  const [sel, setSel] = useState({ start: 0, end: 0 });
  const bodyRef = useRef<TextInput>(null);
  const tagsInputRef = useRef<TextInput>(null);
  // Toolbar state. `pendingMarks` are the formats toggled on at a bare cursor:
  // they format whatever is typed next (see transformTextChange) and are
  // re-derived from the text whenever the collapsed cursor actually moves.
  const [pendingMarks, setPendingMarks] = useState<InlineMark[]>([]);
  const pendingRef = useRef<InlineMark[]>([]);
  const selRef = useRef<TextSelection>({ start: 0, end: 0 });
  const [showToolbar, setShowToolbar] = useState(false);
  const historyRef = useRef(new BodyHistory());
  const [historyState, setHistoryState] = useState({ undo: false, redo: false });
  const syncHistoryState = useCallback(() => {
    setHistoryState({
      undo: historyRef.current.canUndo,
      redo: historyRef.current.canRedo,
    });
  }, []);

  const setPending = useCallback((marks: InlineMark[]) => {
    pendingRef.current = marks;
    setPendingMarks(marks);
  }, []);

  const notesRef = useRef<Note[]>([]);
  const loadedRef = useRef(false);
  const revisionRef = useRef(0);
  const savedRevisionRef = useRef(0);
  const queuedRevisionRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    loadedRef.current = loaded;
  }, [loaded]);

  const markDirty = useCallback(() => {
    revisionRef.current += 1;
    setSaveStatus("pending");
  }, []);

  // Write the latest notes to storage, cancelling any debounced write that is
  // still pending. Saves are chained so two flushes can never land out of order.
  // On failure the revision stays un-queued and the pill shows Retry (saveNotes
  // now throws instead of swallowing quota errors).
  const flushSave = useCallback((): Promise<void> => {
    if (!loadedRef.current) return Promise.resolve();
    if (revisionRef.current <= queuedRevisionRef.current) {
      return saveChainRef.current;
    }
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const revision = revisionRef.current;
    const snapshot = notesRef.current.filter(hasContent);
    queuedRevisionRef.current = revision;
    setSaveStatus("saving");

    const save = saveChainRef.current.then(() => saveNotes(snapshot));
    saveChainRef.current = save.catch(() => {});
    void save.then(
      () => {
        savedRevisionRef.current = revision;
        setSaveStatus(
          revisionRef.current === revision ? "saved" : "pending",
        );
      },
      (error) => {
        console.error("Failed to save notes", error);
        queuedRevisionRef.current = savedRevisionRef.current;
        if (revisionRef.current === revision) setSaveStatus("error");
      },
    );
    return save.catch(() => {});
  }, []);

  // Debounced autosave: every edit resets the timer, so storage only sees one
  // write after the user pauses typing.
  useEffect(() => {
    notesRef.current = notes;
    if (!loaded) return;
    if (revisionRef.current <= savedRevisionRef.current) return;

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      if (revisionRef.current > savedRevisionRef.current) void flushSave();
    }, AUTOSAVE_DELAY_MS);

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [notes, loaded, flushSave]);

  // Flush when leaving the screen or backgrounding the app so nothing is lost.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") void flushSave();
    });
    return () => {
      subscription.remove();
      void flushSave();
    };
  }, [flushSave]);

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, () => setKeyboardOpen(true));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadNotesFromStorage = async () => {
      let stored: Note[] = [];
      try {
        stored = await loadNotes({ throwOnError: true });
      } catch (error) {
        console.error("Failed to load notes", error);
        return;
      }
      if (!active) return;
      setNotes((prev) => {
        if (prev.length === 0) return stored;
        const ids = new Set(prev.map((n) => n.id));
        return [...prev, ...stored.filter((n) => !ids.has(n.id))];
      });
      setLoaded(true);
    };
    void loadNotesFromStorage();
    return () => {
      active = false;
    };
  }, []);

  // Reload when Settings clears or imports data so stale notes can't resurrect.
  useEffect(
    () =>
      subscribeStorageChanges(() => {
        void (async () => {
          try {
            setNotes(await loadNotes({ throwOnError: true }));
          } catch (error) {
            console.error("Failed to reload notes", error);
          }
        })();
      }),
    [],
  );

  const selected = notes.find((n) => n.id === selectedId) ?? null;
  const menuNote = notes.find((n) => n.id === menuNoteId) ?? null;

  // Preview lines with inline state carried across lines, so a bold run
  // spanning an Enter renders bold on both lines.
  const previewBlocks = useMemo(() => {
    const body = selected?.body ?? "";
    const blocks: { parsed: ReturnType<typeof parseBlockLine>; segments: InlineSegment[] }[] =
      [];
    let carry: InlineMark[] = [];
    for (const line of body.split("\n")) {
      const parsed = parseBlockLine(line);
      const { segments, endMarks } = tokenizeInline(parsed.content, carry);
      carry = endMarks;
      blocks.push({ parsed, segments });
    }
    return blocks;
  }, [selected?.body]);

  const activeNotes = useMemo(
    () => notes.filter((note) => hasContent(note) && !note.deleted),
    [notes],
  );
  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of activeNotes) {
      for (const tag of note.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }, [activeNotes]);
  const searchResults = useMemo(
    () => searchNotes(notes, searchQuery),
    [notes, searchQuery],
  );
  const visibleNotes = useMemo(() => {
    let filtered: Note[];
    switch (listMode) {
      case "pinned":
        filtered = activeNotes.filter((note) => note.pinned && !note.archived);
        break;
      case "archive":
        filtered = activeNotes.filter((note) => note.archived);
        break;
      case "trash":
        filtered = notes.filter((note) => hasContent(note) && note.deleted);
        break;
      case "tag":
        filtered = activeNotes.filter(
          (note) => !note.archived && note.tags.includes(activeTag ?? ""),
        );
        break;
      case "search":
        filtered = searchResults;
        break;
      default:
        filtered = activeNotes.filter((note) => !note.archived);
    }
    return [...filtered].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sortMode === "title") {
        return (a.title.trim() || "Untitled").localeCompare(
          b.title.trim() || "Untitled",
        );
      }
      if (sortMode === "created") return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt;
    });
  }, [activeNotes, activeTag, listMode, notes, searchResults, sortMode]);

  const notesSections = useMemo<NotesSection[]>(() => {
    if (visibleNotes.length === 0) return [];
    if (listMode === "pinned") {
      return [{ key: "pinned", title: "Pinned", data: visibleNotes }];
    }
    let remaining = visibleNotes;
    const sections: NotesSection[] = [];
    if (listMode !== "archive" && listMode !== "trash") {
      const pinned = visibleNotes.filter((note) => note.pinned);
      if (pinned.length > 0) {
        sections.push({ key: "pinned", title: "Pinned", data: pinned });
      }
      remaining = visibleNotes.filter((note) => !note.pinned);
    }
    const grouped = groupNotesByDate(remaining, {
      field:
        listMode === "trash"
          ? "deletedAt"
          : sortMode === "created"
            ? "createdAt"
            : "updatedAt",
      sort: sortMode,
    });
    sections.push(...grouped);
    return sections;
  }, [listMode, sortMode, visibleNotes]);

  const listTitle =
    listMode === "pinned"
      ? "Pinned"
      : listMode === "archive"
        ? "Archive"
        : listMode === "trash"
          ? "Trash"
          : listMode === "tag"
            ? activeTag ?? "Tag"
            : listMode === "search"
              ? "Search Results"
              : "All Notes";
  const homeCollections = useMemo(
    () => [
      {
        id: "all" as const,
        title: "All Notes",
        count: activeNotes.filter((note) => !note.archived).length,
        icon: "note" as const,
      },
      {
        id: "pinned" as const,
        title: "Pinned",
        count: activeNotes.filter((note) => note.pinned && !note.archived).length,
        icon: "pin" as const,
      },
      {
        id: "archive" as const,
        title: "Archive",
        count: activeNotes.filter((note) => note.archived).length,
        icon: "archive" as const,
      },
      {
        id: "trash" as const,
        title: "Recently Deleted",
        count: notes.filter((note) => hasContent(note) && note.deleted).length,
        icon: "delete" as const,
      },
    ],
    [activeNotes, notes],
  );
  const openNotesOptions = () => {
    Alert.alert("Notes options", undefined, [
      ...SORT_OPTIONS.map((option) => ({
        text: `${option.key === sortMode ? "✓ " : ""}Sort by ${option.label}`,
        onPress: () => setSortMode(option.key),
      })),
      {
        text: "Recently Deleted",
        onPress: () => {
          setSelectionMode(false);
          setSelectedIds(new Set());
          setListMode("trash");
        },
      },
      { text: "Cancel", style: "cancel" as const },
    ]);
  };

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Bulk actions for Select mode: one state update + one save for the batch.
  const doBulkAction = (action: BulkAction) => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    const now = Date.now();
    const idSet = new Set(ids);
    markDirty();
    if (action === "share") {
      const text = ids
        .map((id) => notesRef.current.find((n) => n.id === id))
        .filter(Boolean)
        .map((note) =>
          [note!.title.trim(), plainTextBody(note!.body)]
            .filter(Boolean)
            .join("\n\n"),
        )
        .join("\n\n---\n\n");
      void Share.share({ message: text || "Empty note" }).catch(() => {});
      exitSelectionMode();
      return;
    }
    if (action === "delete" && listMode === "trash") {
      const doomed = notesRef.current.filter((n) => idSet.has(n.id));
      const next = notesRef.current.filter((n) => !idSet.has(n.id));
      notesRef.current = next;
      setNotes(next);
      doomed.forEach((n) => void deleteNoteFiles(n));
    } else {
      const allPinned = ids.every(
        (id) => notesRef.current.find((n) => n.id === id)?.pinned,
      );
      const next = notesRef.current.map((note) => {
        if (!idSet.has(note.id)) return note;
        if (action === "pin") return { ...note, pinned: !allPinned, updatedAt: now };
        if (action === "archive")
          return { ...note, archived: listMode !== "archive", updatedAt: now };
        if (action === "restore")
          return { ...note, deleted: false, deletedAt: null, archived: false, updatedAt: now };
        return { ...note, deleted: true, deletedAt: now, archived: false, updatedAt: now };
      });
      notesRef.current = next;
      setNotes(next);
    }
    exitSelectionMode();
    void flushSave();
  };

  const selectNote = useCallback(
    (id: string | null) => {
      setAutofocusTitle(false);
      if (id !== null) {
        setTagsText("");
        setPreview(false);
        setSel({ start: 0, end: 0 });
        selRef.current = { start: 0, end: 0 };
        setPending([]);
        historyRef.current.clear();
        syncHistoryState();
      }
      setSelectedId(id);
    },
    [setPending, syncHistoryState],
  );

  useFocusEffect(
    useCallback(() => {
      if (!loaded) return;
      let active = true;
      void AsyncStorage.getItem(STORAGE_KEYS.openNoteId)
        .then(async (id) => {
          if (!id) return;
          if (
            active &&
            notesRef.current.some((note) => note.id === id && !note.deleted)
          ) {
            setListMode(null);
            setActiveTag(null);
            selectNote(id);
          }
          await AsyncStorage.removeItem(STORAGE_KEYS.openNoteId);
        })
        .catch((error) =>
          console.error("Failed to open search result", error),
        );
      return () => {
        active = false;
      };
    }, [loaded, selectNote]),
  );

  // Closing the editor flushes any pending debounced write first. Empty
  // drafts are discarded instead of being left behind as "New Note" ghosts.
  const closeEditor = useCallback(() => {
    const current = notesRef.current.find((n) => n.id === selectedId);
    if (current && !hasContent(current)) {
      const next = notesRef.current.filter((n) => n.id !== selectedId);
      notesRef.current = next;
      setNotes(next);
    }
    void flushSave();
    setSelectedId(null);
  }, [flushSave, selectedId]);

  // Android hardware back closes the editor (after an autosave flush) instead
  // of leaving the app.
  useEffect(() => {
    if (!selectedId) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        closeEditor();
        return true;
      },
    );
    return () => subscription.remove();
  }, [selectedId, closeEditor]);

  useEffect(() => {
    if (selectedId || listMode === null) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        setListMode(null);
        return true;
      },
    );
    return () => subscription.remove();
  }, [listMode, selectedId]);

  const createNote = () => {
    const now = Date.now();
    const note: Note = {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      title: "",
      body: "",
      updatedAt: now,
      pinned: false,
      createdAt: now,
      tags: [],
      archived: false,
      attachments: [],
      type: "text",
      checklistItems: [],
      backgroundColor: "default",
      labels: [],
      deleted: false,
      deletedAt: null,
      sortOrder: now,
      reminder: null,
    };
    // Don't mark a blank draft dirty: adding a note alone must not write
    // anything to storage.
    setSaveStatus("saved");
    setNotes((prev) => [note, ...prev]);
    selectNote(note.id);
    setAutofocusTitle(true);
  };

  const updateSelected = (
    patch: Partial<
      Pick<Note, "title" | "body" | "pinned" | "tags" | "archived" | "attachments">
    >,
  ) => {
    if (!selectedId) return;
    markDirty();
    setNotes((prev) =>
      prev.map((n) =>
        n.id === selectedId ? { ...n, ...patch, updatedAt: Date.now() } : n,
      ),
    );
  };

  const commitTags = () => {
    if (!selected) return;
    const tags = [...new Set([...selected.tags, ...parseTags(tagsText)])].slice(
      0,
      12,
    );
    if (tags.join(",") !== selected.tags.join(",")) updateSelected({ tags });
    setTagsText("");
  };

  const removeTag = (tag: string) => {
    if (!selected) return;
    updateSelected({ tags: selected.tags.filter((value) => value !== tag) });
  };

  // --- Editor toolbar --------------------------------------------------------
  // Focus handling: Pressable taps can blur the body input on some platforms,
  // so every toolbar action ends by refocusing it and restoring the exact
  // selection (the web equivalent of preventing default on mousedown). Text
  // and selection only ever change through commitBody, which also records
  // undo history *before* the edit lands.
  const focusAndRestoreSelection = useCallback((selection: TextSelection) => {
    selRef.current = selection;
    setSel(selection);
    requestAnimationFrame(() => {
      bodyRef.current?.focus();
      bodyRef.current?.setSelection?.(selection.start, selection.end);
    });
  }, []);

  const commitBody = useCallback(
    (
      nextBody: string,
      selection: TextSelection,
      mode: "push" | "coalesce" | "none",
      opts?: { focus?: boolean },
    ) => {
      if (!selectedId) return;
      const current = notesRef.current.find((n) => n.id === selectedId);
      if (!current) return;
      if (mode !== "none") {
        const pushed = historyRef.current.push(
          { body: current.body, selection: { ...selRef.current } },
          Date.now(),
          mode === "coalesce",
        );
        if (pushed) syncHistoryState();
      }
      markDirty();
      setNotes((prev) =>
        prev.map((n) =>
          n.id === selectedId
            ? { ...n, body: nextBody, updatedAt: Date.now() }
            : n,
        ),
      );
      selRef.current = selection;
      setSel(selection);
      if (opts?.focus !== false) focusAndRestoreSelection(selection);
    },
    [markDirty, selectedId, focusAndRestoreSelection, syncHistoryState],
  );

  // One tap, Keep-style: a selection toggles immediately; a bare cursor
  // toggles a pending mark for upcoming typing (stays on across Enter until
  // tapped off, when closeMarkAtCursor stops following text falling back
  // inside the old markers).
  const toggleInlineMark = useCallback(
    (mark: InlineMark) => {
      if (!selectedId) return;
      const current = notesRef.current.find((n) => n.id === selectedId);
      if (!current) return;
      const s = selRef.current;
      if (s.start !== s.end) {
        const result = toggleInlineSelection(current.body, s, mark);
        commitBody(result.text, result.selection, "push");
        return;
      }
      const activeNow = new Set<InlineMark>([
        ...pendingRef.current,
        ...marksAt(current.body, s.start),
      ]);
      if (activeNow.has(mark)) {
        setPending(pendingRef.current.filter((m) => m !== mark));
        const closed = closeMarkAtCursor(current.body, s.start, mark);
        if (closed.text !== current.body) {
          commitBody(
            closed.text,
            { start: closed.cursor, end: closed.cursor },
            "push",
          );
        } else {
          focusAndRestoreSelection({ start: closed.cursor, end: closed.cursor });
        }
      } else {
        setPending(
          [...pendingRef.current, mark].filter(
            (m, i, arr) => arr.indexOf(m) === i,
          ),
        );
        focusAndRestoreSelection(s);
      }
    },
    [commitBody, focusAndRestoreSelection, selectedId, setPending],
  );

  const applyBlockToggle = useCallback(
    (kind: BlockToggleKind) => {
      if (!selectedId) return;
      const current = notesRef.current.find((n) => n.id === selectedId);
      if (!current) return;
      const result = toggleBlock(current.body, selRef.current, kind);
      commitBody(result.text, result.selection, "push");
    },
    [commitBody, selectedId],
  );

  const applyIndent = useCallback(
    (dir: 1 | -1) => {
      if (!selectedId) return;
      const current = notesRef.current.find((n) => n.id === selectedId);
      if (!current) return;
      const result = indentLines(current.body, selRef.current, dir);
      if (result.text !== current.body)
        commitBody(result.text, result.selection, "push");
      else focusAndRestoreSelection(selRef.current);
    },
    [commitBody, focusAndRestoreSelection, selectedId],
  );

  const clearFormatting = useCallback(() => {
    if (!selectedId) return;
    const current = notesRef.current.find((n) => n.id === selectedId);
    if (!current) return;
    const s = selRef.current;
    if (s.start === s.end) {
      // Nothing selected: clearing just drops pending marks for the next keystrokes.
      setPending([]);
      focusAndRestoreSelection(s);
      return;
    }
    const result = clearInlineFormatting(current.body, s);
    commitBody(result.text, result.selection, "push");
  }, [commitBody, focusAndRestoreSelection, selectedId, setPending]);

  const applyUndo = useCallback(() => {
    if (!selectedId) return;
    const current = notesRef.current.find((n) => n.id === selectedId);
    if (!current) return;
    const target = historyRef.current.undo({
      body: current.body,
      selection: { ...selRef.current },
    });
    if (!target) return;
    syncHistoryState();
    commitBody(target.body, target.selection, "none");
  }, [commitBody, selectedId, syncHistoryState]);

  const applyRedo = useCallback(() => {
    if (!selectedId) return;
    const current = notesRef.current.find((n) => n.id === selectedId);
    if (!current) return;
    const target = historyRef.current.redo({
      body: current.body,
      selection: { ...selRef.current },
    });
    if (!target) return;
    syncHistoryState();
    commitBody(target.body, target.selection, "none");
  }, [commitBody, selectedId, syncHistoryState]);

  // Typing pipeline: list continuation/exit, Backspace-at-item-start, Tab and
  // pending-mark wrapping all live in transformTextChange. The native cursor
  // is only restored when the pipeline actually rewrote the raw text, so
  // normal typing (and IME composition) is left untouched.
  const onBodyChange = useCallback(
    (nextRaw: string) => {
      const current = notesRef.current.find((n) => n.id === selectedId);
      if (!current) return;
      const result = transformTextChange(
        current.body,
        nextRaw,
        selRef.current,
        pendingRef.current,
      );
      commitBody(
        result.text,
        { start: result.cursor, end: result.cursor },
        "coalesce",
        { focus: result.text !== nextRaw },
      );
    },
    [commitBody, selectedId],
  );

  const onSelectionChange = (e: {
    nativeEvent: TextInputSelectionChangeEventData;
  }) => {
    const next = e.nativeEvent.selection;
    const prev = selRef.current;
    selRef.current = next;
    setSel(next);
    // A moved bare cursor re-derives pending marks from the text there, so
    // tapping into plain text turns Bold off. Programmatic restores to the
    // same position are ignored, keeping a just-toggled pending mark alive.
    if (
      next.start === next.end &&
      (next.start !== prev.start || next.end !== prev.end)
    ) {
      const current = notesRef.current.find((n) => n.id === selectedId);
      if (current) setPending(marksAt(current.body, next.start));
    }
  };

  // Desktop web shortcuts: Ctrl/Cmd+B, I, U, Z, Shift+Z.
  const onBodyKeyPress =
    Platform.OS === "web"
      ? (e: {
          nativeEvent: {
            key: string;
            metaKey?: boolean;
            ctrlKey?: boolean;
            shiftKey?: boolean;
            preventDefault?: () => void;
          };
        }) => {
          const action = shortcutAction(e.nativeEvent.key, {
            metaKey: !!e.nativeEvent.metaKey,
            ctrlKey: !!e.nativeEvent.ctrlKey,
            shiftKey: !!e.nativeEvent.shiftKey,
          });
          if (!action) return;
          e.nativeEvent.preventDefault?.();
          if (action === "undo") applyUndo();
          else if (action === "redo") applyRedo();
          else toggleInlineMark(action);
        }
      : undefined;

  // --- Attachments ----------------------------------------------------------
  const addPdf = async () => {
    if (!selected || attaching) return;
    setAttaching(true);
    try {
      const attachment = await pickPdfAttachment(selected.id);
      if (attachment) {
        updateSelected({
          attachments: [...(selected.attachments ?? []), attachment],
        });
        void successFeedback();
      }
    } catch (error) {
      Alert.alert(
        "Couldn't add PDF",
        error instanceof AttachmentError
          ? error.message
          : "Something went wrong importing that PDF.",
      );
    } finally {
      setAttaching(false);
    }
  };

  const addImage = async (source: "library" | "camera") => {
    if (!selected || attaching) return;
    setAttaching(true);
    try {
      const attachment = await pickImageAttachment(selected.id, source);
      if (attachment) {
        updateSelected({
          attachments: [...(selected.attachments ?? []), attachment],
        });
        void successFeedback();
      }
    } catch (error) {
      Alert.alert(
        "Couldn't add image",
        error instanceof AttachmentError
          ? error.message
          : "Something went wrong adding that image.",
      );
    } finally {
      setAttaching(false);
    }
  };

  const promptAddImage = () => {
    Alert.alert("Add image", undefined, [
      { text: "Photo library", onPress: () => void addImage("library") },
      { text: "Take photo", onPress: () => void addImage("camera") },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const promptAddAttachment = () => {
    Alert.alert("Add attachment", undefined, [
      { text: "Photo library", onPress: () => void addImage("library") },
      { text: "Take photo", onPress: () => void addImage("camera") },
      { text: "Import PDF", onPress: () => void addPdf() },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const removeAttachment = (attachment: NoteAttachment) => {
    if (!selected) return;
    updateSelected({
      attachments: (selected.attachments ?? []).filter(
        (a) => a.id !== attachment.id,
      ),
    });
    void deleteAttachmentFile(attachment);
    if (fullscreen?.id === attachment.id) setFullscreen(null);
  };

  const openOne = async (attachment: NoteAttachment) => {
    try {
      await openAttachment(attachment);
    } catch {
      Alert.alert("Couldn't open file", "No app on this device can open it.");
    }
  };

  const insertExtractedText = (attachment: NoteAttachment) => {
    if (!selected || !attachment.extractedText) return;
    const current = notesRef.current.find((n) => n.id === selected.id);
    if (!current) return;
    const separator = current.body.trim() ? "\n\n" : "";
    const nextBody = `${current.body}${separator}— from ${attachment.fileName} —\n${attachment.extractedText}`;
    commitBody(
      nextBody,
      { start: nextBody.length, end: nextBody.length },
      "push",
      { focus: false },
    );
    void successFeedback();
  };

  // --- Note menu actions ------------------------------------------------------
  const openNoteMenu = (id: string) => {
    void tapFeedback("medium");
    setMenuNoteId(id);
  };

  const closeNoteMenu = () => setMenuNoteId(null);

  const togglePinned = (id: string) => {
    const note = notesRef.current.find((n) => n.id === id);
    if (!note) return;
    markDirty();
    const next = notesRef.current.map((n) =>
      n.id === id ? { ...n, pinned: !n.pinned, updatedAt: Date.now() } : n,
    );
    notesRef.current = next;
    setNotes(next);
    closeNoteMenu();
    void flushSave();
  };

  const toggleArchived = (id: string) => {
    const next = notesRef.current.map((n) =>
      n.id === id ? { ...n, archived: !n.archived, updatedAt: Date.now() } : n,
    );
    notesRef.current = next;
    setNotes(next);
    markDirty();
    closeNoteMenu();
    void flushSave();
  };

  const duplicateNote = async (id: string) => {
    const source = notesRef.current.find((n) => n.id === id);
    if (!source) return;
    closeNoteMenu();
    const now = Date.now();
    const newId = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    const attachments = await copyAttachmentsForDuplicate(
      newId,
      source.attachments ?? [],
    );
    const copy: Note = {
      ...source,
      id: newId,
      title: `${source.title.trim() || "Untitled"} copy`,
      pinned: false,
      createdAt: now,
      updatedAt: now,
      attachments,
    };
    markDirty();
    const next = notesRef.current.map((n) => n);
    const at = next.findIndex((n) => n.id === id);
    next.splice(at === -1 ? 0 : at + 1, 0, copy);
    notesRef.current = next;
    setNotes(next);
    void successFeedback();
    void flushSave();
  };

  const shareNote = async (note: Note) => {
    closeNoteMenu();
    const body = plainTextBody(note.body);
    const tagLine =
      note.tags.length > 0 ? note.tags.map((t) => `#${t}`).join(" ") : "";
    const text = [note.title.trim(), body, tagLine].filter(Boolean).join("\n\n");
    try {
      await Share.share({ message: text || "Empty note", title: note.title });
    } catch {
      // User dismissed the share sheet.
    }
  };

  const removeNote = (id: string) => {
    const note = notesRef.current.find((n) => n.id === id);
    if (!note) return;
    markDirty();
    const now = Date.now();
    const isPermanent = note.deleted;
    const next = isPermanent
      ? notesRef.current.filter((n) => n.id !== id)
      : notesRef.current.map((n) =>
          n.id === id
            ? { ...n, deleted: true, deletedAt: now, archived: false, updatedAt: now }
            : n,
        );
    notesRef.current = next;
    setNotes(next);
    if (isPermanent) void deleteNoteFiles(note);
    void flushSave();
  };

  const restoreNote = (id: string) => {
    const now = Date.now();
    markDirty();
    const next = notesRef.current.map((n) =>
      n.id === id
        ? { ...n, deleted: false, deletedAt: null, archived: false, updatedAt: now }
        : n,
    );
    notesRef.current = next;
    setNotes(next);
    closeNoteMenu();
    void flushSave();
  };

  const deleteNote = async (id: string) => {
    closeNoteMenu();
    const { confirmDelete } = await readSettings();
    const target = notesRef.current.find((n) => n.id === id);
    const permanent = target?.deleted === true;
    if (!confirmDelete) {
      removeNote(id);
      return;
    }
    Alert.alert(
      permanent ? "Permanently delete note?" : "Move note to Trash?",
      permanent
        ? "This cannot be undone."
        : "You can restore it from Trash.",
      [
      { text: "Cancel", style: "cancel" },
      {
        text: permanent ? "Delete permanently" : "Move to Trash",
        style: "destructive",
        onPress: () => removeNote(id),
      },
      ],
    );
  };

  if (selected) {
    const attachments = selected.attachments ?? [];
    // Button active states are derived from the text + selection on every
    // render (plus pending marks at a bare cursor), never hand-kept flags.
    const hasSelection = sel.start !== sel.end;
    const activeMarks = new Set<InlineMark>(
      hasSelection
        ? marksForSelection(selected.body, sel)
        : [...pendingMarks, ...marksAt(selected.body, sel.start)],
    );
    const blockState = blockStateForSelection(selected.body, sel);
    const markColor = (active: boolean) =>
      active ? colors.onAccent : colors.text;

    const renderInlineSegments = (
      segments: InlineSegment[],
      opts?: { done?: boolean },
    ) =>
      segments.map((segment, i) => {
        let inner: ReactNode = segment.text;
        if (segment.marks.includes("strike") || opts?.done) {
          inner = (
            <Text style={{ textDecorationLine: "line-through" }}>{inner}</Text>
          );
        }
        if (segment.marks.includes("underline")) {
          inner = (
            <Text style={{ textDecorationLine: "underline" }}>{inner}</Text>
          );
        }
        return (
          <Text
            key={i}
            style={{
              ...(segment.marks.includes("bold") ? { fontWeight: "800" } : {}),
              ...(segment.marks.includes("italic")
                ? { fontStyle: "italic" }
                : {}),
            }}
          >
            {inner}
          </Text>
        );
      });

    const renderPreviewBlock = (
      block: (typeof previewBlocks)[number],
      i: number,
    ) => {
      const { parsed, segments } = block;
      const indentStyle = {
        marginLeft: Math.floor(parsed.indent.length / 2) * 18,
      };
      if (parsed.kind === "heading") {
        return (
          <Text
            key={i}
            style={[
              parsed.level === 1
                ? styles.notePreviewHeading
                : styles.notePreviewSubheading,
              indentStyle,
            ]}
          >
            {renderInlineSegments(segments)}
          </Text>
        );
      }
      if (parsed.kind === "task") {
        return (
          <View
            key={i}
            style={[
              { flexDirection: "row", alignItems: "flex-start" },
              indentStyle,
            ]}
          >
            <Pressable
              onPress={() => {
                const nextBody = toggleTaskAtLine(selected.body, i);
                if (nextBody !== selected.body) {
                  commitBody(nextBody, { ...selRef.current }, "push", {
                    focus: false,
                  });
                  void successFeedback();
                }
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityState={{ checked: parsed.checked }}
              accessibilityLabel={parsed.checked ? "Mark as not done" : "Mark as done"}
            >
              <Text
                style={[
                  styles.notePreviewCheckbox,
                  parsed.checked && { color: colors.palette[1] },
                ]}
              >
                {parsed.checked ? "☑" : "☐"}
              </Text>
            </Pressable>
            <Text
              style={[
                styles.notePreviewBullet,
                parsed.checked && { opacity: 0.65 },
              ]}
            >
              {renderInlineSegments(segments, { done: parsed.checked })}
            </Text>
          </View>
        );
      }
      if (parsed.kind === "bullet") {
        return (
          <View
            key={i}
            style={[
              { flexDirection: "row", alignItems: "flex-start" },
              indentStyle,
            ]}
          >
            <Text style={styles.notePreviewBullet}>•</Text>
            <Text style={styles.notePreviewBullet}>
              {renderInlineSegments(segments)}
            </Text>
          </View>
        );
      }
      if (parsed.kind === "numbered") {
        return (
          <View
            key={i}
            style={[
              { flexDirection: "row", alignItems: "flex-start" },
              indentStyle,
            ]}
          >
            <Text style={styles.notePreviewBullet}>{parsed.number}.</Text>
            <Text style={styles.notePreviewBullet}>
              {renderInlineSegments(segments)}
            </Text>
          </View>
        );
      }
      return (
        <Text key={i} style={[styles.notePreviewBody, indentStyle]}>
          {renderInlineSegments(segments)}
          {parsed.content === "" ? " " : null}
        </Text>
      );
    };

    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Animated.View
          style={{ flex: 1 }}
          entering={FadeIn.duration(160)}
          exiting={FadeOut.duration(120)}
        >
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            keyboardVerticalOffset={0}
          >
          <View
            style={[
              styles.noteEditorContainer,
              {
                paddingBottom: keyboardOpen
                  ? 0
                  : insets.bottom + sizes.tabBarHeight + 20,
              },
            ]}
          >
            <View style={styles.noteEditorHeader}>
              <Pressable
                style={styles.notesEditorBackButton}
                onPress={closeEditor}
                accessibilityRole="button"
                accessibilityLabel={`Back to ${listMode ? listTitle : "Notes"}`}
              >
                <NoteIcon name="back" size={22} color={colors.accent} />
                <Text style={styles.notesEditorBackText} numberOfLines={1}>
                  {listMode ? listTitle : "Notes"}
                </Text>
              </Pressable>
              <View style={styles.notesEditorTopActions}>
                <Pressable
                  style={styles.notesHeaderButton}
                  onPress={() => void shareNote(selected)}
                  accessibilityRole="button"
                  accessibilityLabel="Share note"
                >
<NoteIcon name="share" size={20} color={colors.accent} />
                </Pressable>
                <Pressable
                  style={styles.notesHeaderButton}
                  onPress={() => openNoteMenu(selected.id)}
                  accessibilityRole="button"
                  accessibilityLabel="Note options"
                >
<NoteIcon name="options" size={21} color={colors.accent} />
                </Pressable>
                <Pressable
                  style={[
                    styles.editorSavePill,
                    (saveStatus === "saved" || saveStatus === "saving") &&
                      styles.editorSavePillSaved,
                    saveStatus === "error" && { backgroundColor: colors.danger },
                  ]}
                  onPress={() => {
                    if (saveStatus === "saved" || saveStatus === "saving") return;
                    if (saveStatus !== "error") void successFeedback();
                    void flushSave();
                  }}
                  disabled={saveStatus === "saved" || saveStatus === "saving"}
                  accessibilityRole="button"
                  accessibilityLabel={
                    saveStatus === "saved"
                      ? "All changes saved"
                      : saveStatus === "saving"
                        ? "Saving changes"
                        : saveStatus === "error"
                          ? "Save failed, tap to retry"
                          : "Save note"
                  }
                >
                  <NoteIcon
                    name={
                      saveStatus === "saved"
                        ? "saved"
                        : saveStatus === "saving"
                          ? "saving"
                          : saveStatus === "error"
                            ? "error"
                            : "save"
                    }
                    size={15}
                    color={
                      saveStatus === "saved" || saveStatus === "saving"
                        ? colors.accent
                        : colors.onAccent
                    }
                  />
                  <Text
                    style={[
                      styles.editorSavePillText,
                      (saveStatus === "saved" || saveStatus === "saving") &&
                        styles.editorSavePillTextSaved,
                      saveStatus === "error" && { color: colors.onAccent },
                    ]}
                  >
                    {saveStatus === "saved"
                      ? "Saved"
                      : saveStatus === "saving"
                        ? "Saving"
                        : saveStatus === "error"
                          ? "Retry"
                          : "Save"}
                  </Text>
                </Pressable>
              </View>
            </View>

            <Text style={styles.notesEditorTimestamp}>
              {formatDate(selected.updatedAt)} · {wordCount(selected.body)}{" "}
              {wordCount(selected.body) === 1 ? "word" : "words"}
            </Text>
            <TextInput
              style={styles.noteEditorTitleInput}
              placeholder="Title"
              placeholderTextColor={colors.muted}
              value={selected.title}
              onChangeText={(title) => updateSelected({ title })}
              autoFocus={autofocusTitle}
            />

            {preview ? (
              <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 12 }}>
                {selected.body.trim() === "" ? (
                  <Text style={[styles.notePreviewBody, { color: colors.muted }]}>
                    Nothing to preview yet.
                  </Text>
                ) : (
                  previewBlocks.map((block, i) => renderPreviewBlock(block, i))
                )}
              </ScrollView>
            ) : (
              <TextInput
                ref={bodyRef}
                style={styles.noteEditorBodyInput}
                placeholder="Start writing..."
                placeholderTextColor={colors.muted}
                value={selected.body}
                onChangeText={onBodyChange}
                onSelectionChange={onSelectionChange}
                onKeyPress={onBodyKeyPress}
                multiline
                textAlignVertical="top"
              />
            )}

            {attachments.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.noteAttachStrip}
              >
                {attachments.map((attachment) =>
                  attachment.kind === "image" ? (
                    <View key={attachment.id} style={styles.noteAttachThumbWrap}>
                      <Pressable
                        onPress={() => setFullscreen(attachment)}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${attachment.fileName}`}
                      >
                        <Image
                          source={{ uri: absoluteUri(attachment.uri) }}
                          style={styles.noteAttachThumb}
                          resizeMode="cover"
                        />
                      </Pressable>
                      <Pressable
                        style={styles.noteAttachRemove}
                        onPress={() => removeAttachment(attachment)}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${attachment.fileName}`}
                      >
                        <NoteIcon name="close" size={16} color={colors.onAccent} />
                      </Pressable>
                    </View>
                  ) : (
                    <View key={attachment.id} style={styles.noteAttachPdf}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <NoteIcon name="note" size={22} color={colors.danger} active />
                        <Text style={styles.noteAttachName} numberOfLines={1}>
                          {attachment.fileName}
                        </Text>
                        <Pressable
                          onPress={() => removeAttachment(attachment)}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${attachment.fileName}`}
                        >
                          <NoteIcon name="clear" size={20} color={colors.muted} />
                        </Pressable>
                      </View>
                      <Text style={styles.noteAttachMeta}>
                        {attachment.pageCount
                          ? `${attachment.pageCount} page${attachment.pageCount === 1 ? "" : "s"}`
                          : "PDF"}
                        {attachment.sizeBytes
                          ? ` · ${humanSize(attachment.sizeBytes)}`
                          : ""}
                        {attachment.extractedText
                          ? ` · text ready`
                          : " · no readable text (scanned?)"}
                      </Text>
                      <View style={styles.noteAttachActions}>
                        <Pressable
                          onPress={() => void openOne(attachment)}
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${attachment.fileName}`}
                        >
                          <Text style={styles.noteAttachActionText}>Open</Text>
                        </Pressable>
                        {attachment.extractedText ? (
                          <Pressable
                            onPress={() => insertExtractedText(attachment)}
                            accessibilityRole="button"
                            accessibilityLabel="Insert extracted PDF text into note"
                          >
                            <Text style={styles.noteAttachActionText}>
                              Insert text
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  ),
                )}
              </ScrollView>
            ) : null}

            <View style={styles.notesEditorTags}>
              {selected.tags.map((tag) => (
                <Pressable
                  key={tag}
                  style={styles.notesEditorTagChip}
                  onPress={() => removeTag(tag)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove tag ${tag}`}
                >
                  <Text style={styles.notesEditorTagText}>#{tag}</Text>
                  <NoteIcon name="close" size={14} color={colors.muted} />
                </Pressable>
              ))}
              <View style={styles.notesEditorAddTag}>
                <NoteIcon
                  name="tag"
                  size={17}
                  color={colors.muted}
                />
                <TextInput
                  ref={tagsInputRef}
                  style={styles.noteTagsInput}
                  placeholder="Add tag"
                  placeholderTextColor={colors.muted}
                  value={tagsText}
                  onChangeText={setTagsText}
                  onBlur={commitTags}
                  onSubmitEditing={commitTags}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                />
              </View>
            </View>
            {showToolbar ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.noteToolbar}
                contentContainerStyle={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Bold"
                  active={activeMarks.has("bold")}
                  onPress={() => toggleInlineMark("bold")}
                >
                  <Text
                    style={[
                      styles.noteToolbarTextBold,
                      { color: markColor(activeMarks.has("bold")) },
                    ]}
                  >
                    B
                  </Text>
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Italic"
                  active={activeMarks.has("italic")}
                  onPress={() => toggleInlineMark("italic")}
                >
                  <Text
                    style={[
                      styles.noteToolbarTextItalic,
                      { color: markColor(activeMarks.has("italic")) },
                    ]}
                  >
                    I
                  </Text>
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Underline"
                  active={activeMarks.has("underline")}
                  onPress={() => toggleInlineMark("underline")}
                >
                  <Text
                    style={[
                      styles.noteToolbarTextUnderlined,
                      { color: markColor(activeMarks.has("underline")) },
                    ]}
                  >
                    U
                  </Text>
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Strikethrough"
                  active={activeMarks.has("strike")}
                  onPress={() => toggleInlineMark("strike")}
                >
                  <Text
                    style={[
                      styles.noteToolbarTextStrikethrough,
                      { color: markColor(activeMarks.has("strike")) },
                    ]}
                  >
                    S
                  </Text>
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Heading"
                  active={blockState.headingLevel === 1}
                  onPress={() => applyBlockToggle("heading1")}
                >
                  <Text
                    style={[
                      styles.noteToolbarTextSubheading,
                      { color: markColor(blockState.headingLevel === 1) },
                    ]}
                  >
                    H1
                  </Text>
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Subheading"
                  active={blockState.headingLevel === 2}
                  onPress={() => applyBlockToggle("heading2")}
                >
                  <Text
                    style={[
                      styles.noteToolbarTextSubheading,
                      { color: markColor(blockState.headingLevel === 2) },
                    ]}
                  >
                    H2
                  </Text>
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Bullet list"
                  active={blockState.bullet}
                  onPress={() => applyBlockToggle("bullet")}
                >
                  <NoteIcon
                      name="bulletList"
                      size={20}
                      color={markColor(blockState.bullet)}
                    />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Numbered list"
                  active={blockState.numbered}
                  onPress={() => applyBlockToggle("numbered")}
                >
                  <Text
                    style={[
                      styles.noteToolbarTextNumbered,
                      { color: markColor(blockState.numbered) },
                    ]}
                  >
                    1.
                  </Text>
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Checklist item"
                  active={blockState.checklist}
                  onPress={() => applyBlockToggle("checklist")}
                >
                  <NoteIcon
                      name="checklist"
                      size={20}
                      color={markColor(blockState.checklist)}
                    />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Indent"
                  onPress={() => applyIndent(1)}
                >
                  <NoteIcon
                      name="indent"
                      size={20}
                      color={colors.text}
                    />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Outdent"
                  onPress={() => applyIndent(-1)}
                >
                  <NoteIcon
                      name="outdent"
                      size={20}
                      color={colors.text}
                    />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Clear formatting"
                  onPress={clearFormatting}
                >
                  <NoteIcon
                      name="clearFormatting"
                      size={20}
                      color={colors.text}
                    />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Undo"
                  disabled={!historyState.undo}
                  onPress={applyUndo}
                >
                  <NoteIcon
                      name="undo"
                      size={20}
                      color={colors.text}
                    />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Redo"
                  disabled={!historyState.redo}
                  onPress={applyRedo}
                >
                  <NoteIcon
                      name="redo"
                      size={20}
                      color={colors.text}
                    />
                </ToolbarButton>
                <View style={{ width: 8 }} />
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Add image"
                  disabled={attaching}
                  onPress={promptAddImage}
                >
                  <NoteIcon name="image" size={20} color={colors.accent} />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Import PDF"
                  disabled={attaching}
                  onPress={() => void addPdf()}
                >
                  <NoteIcon
                      name="importPdf"
                      size={20}
                      color={colors.accent}
                    />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label={preview ? "Back to editing" : "Preview note"}
                  active={preview}
                  onPress={() => setPreview((v) => !v)}
                >
                  <NoteIcon
                      name={preview ? "edit" : "preview"}
                      size={20}
                      color={markColor(preview)}
                    />
                </ToolbarButton>
              </ScrollView>
            ) : null}

            <View style={styles.notesBottomToolbar}>
              <Pressable
                style={[
                  styles.notesBottomTool,
                  showToolbar && styles.noteToolbarButtonActive,
                ]}
                onPress={() => setShowToolbar((value) => !value)}
                accessibilityRole="button"
                accessibilityLabel={
                  showToolbar ? "Hide text formatting" : "Show text formatting"
                }
                accessibilityState={{ selected: showToolbar }}
              >
                <Text
                  style={[
                    styles.notesAaLabel,
                    showToolbar && { color: colors.onAccent },
                  ]}
                >
                  Aa
                </Text>
              </Pressable>
              <Pressable
                style={styles.notesBottomTool}
                onPress={() => applyBlockToggle("checklist")}
                accessibilityRole="button"
                accessibilityLabel="Insert checklist"
              >
                <NoteIcon
                  name="checklist"
                  size={21}
                  color={colors.accent}
                />
              </Pressable>
              <Pressable
                style={styles.notesBottomTool}
                onPress={promptAddAttachment}
                disabled={attaching}
                accessibilityRole="button"
                accessibilityLabel="Add image or PDF attachment"
                accessibilityState={{ disabled: attaching }}
              >
                <NoteIcon
                  name="attach"
                  size={21}
                  color={attaching ? colors.muted : colors.accent}
                />
              </Pressable>
              <Pressable
                style={styles.notesBottomTool}
                onPress={() => tagsInputRef.current?.focus()}
                accessibilityRole="button"
                accessibilityLabel="Add tag"
              >
                <NoteIcon
                  name="tag"
                  size={20}
                  color={colors.accent}
                />
              </Pressable>
              <Pressable
                style={styles.notesBottomTool}
                onPress={() => {
                  Keyboard.dismiss();
                  void flushSave();
                }}
                accessibilityRole="button"
                accessibilityLabel="Done"
              >
                <Text
                  style={[
                    styles.notesAaLabel,
                    { color: colors.accent, fontSize: 15 },
                  ]}
                >
                  Done
                </Text>
              </Pressable>
            </View>
          </View>
          </KeyboardAvoidingView>
        </Animated.View>

        <Modal
          visible={fullscreen !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setFullscreen(null)}
        >
          <View style={{ flex: 1, backgroundColor: colors.background }}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setFullscreen(null)}
              accessibilityRole="button"
              accessibilityLabel="Close image"
            />
            {fullscreen ? (
              <>
                <Image
                  source={{ uri: absoluteUri(fullscreen.uri) }}
                  style={{ flex: 1 }}
                  resizeMode="contain"
                />
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "center",
                    gap: 16,
                    paddingBottom: insets.bottom + 18,
                    paddingTop: 10,
                  }}
                >
                  <Pressable
                    onPress={() => void openOne(fullscreen)}
                    accessibilityRole="button"
                    accessibilityLabel="Open image in gallery"
                  >
                    <Text style={styles.noteAttachActionText}>Open</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => removeAttachment(fullscreen)}
                    accessibilityRole="button"
                    accessibilityLabel="Remove image from note"
                  >
                    <Text
                      style={[styles.noteAttachActionText, { color: colors.danger }]}
                    >
                      Remove
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setFullscreen(null)}
                    accessibilityRole="button"
                    accessibilityLabel="Close"
                  >
                    <Text style={styles.noteAttachActionText}>Close</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </View>
        </Modal>
        <NoteActionsMenu
          note={menuNote}
          onClose={closeNoteMenu}
          onTogglePin={togglePinned}
          onDuplicate={(id) => void duplicateNote(id)}
          onToggleArchive={toggleArchived}
          onRestore={restoreNote}
          onShare={(note) => void shareNote(note)}
          onDelete={(id) => void deleteNote(id)}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      {listMode === null ? (
        <NotesHome
          collections={homeCollections}
          tags={allTags}
          results={searchResults.slice(0, 8)}
          query={searchQuery}
          resultCount={searchResults.length}
          onQueryChange={setSearchQuery}
          onCollectionPress={(id) => {
            setSearchQuery("");
            exitSelectionMode();
            setListMode(id);
          }}
          onTagPress={(tag) => {
            setActiveTag(tag);
            setListMode(tag ? "tag" : "all");
          }}
          onShowSearchResults={() => setListMode("search")}
          onOpenNote={selectNote}
          onNoteOptions={openNoteMenu}
          onCreate={createNote}
          onOptions={openNotesOptions}
          onUnifiedSearch={() => router.push("/unified-search")}
        />
      ) : (
        <NotesList
          title={listTitle}
          sections={notesSections}
          noteCount={visibleNotes.length}
          emptyText={
            listMode === "trash"
              ? "Trash is empty"
              : listMode === "archive"
                ? "No archived notes"
                : listMode === "pinned"
                  ? "No pinned notes"
                  : listMode === "tag"
                    ? `No notes tagged ${activeTag ?? ""}`
                    : "No notes found"
          }
          isTrash={listMode === "trash"}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          onToggleSelectionMode={() =>
            selectionMode ? exitSelectionMode() : setSelectionMode(true)
          }
          onToggleSelect={toggleSelect}
          onBulkAction={doBulkAction}
          onBack={() => {
            exitSelectionMode();
            setListMode(null);
          }}
          onOptions={openNotesOptions}
          onCreate={createNote}
          onOpenNote={selectNote}
          onNoteOptions={openNoteMenu}
        />
      )}

      <NoteActionsMenu
        note={menuNote}
        onClose={closeNoteMenu}
        onTogglePin={togglePinned}
        onDuplicate={(id) => void duplicateNote(id)}
        onToggleArchive={toggleArchived}
        onRestore={restoreNote}
        onShare={(note) => void shareNote(note)}
        onDelete={(id) => void deleteNote(id)}
      />
    </SafeAreaView>
  );
}
