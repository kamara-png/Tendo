import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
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
  FlatList,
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
  TouchableOpacity,
  View,
  type StyleProp,
  type TextInputSelectionChangeEventData,
  type ViewStyle,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { colorForId } from "../../lib/colors";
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
  plainInlineText,
  shortcutAction,
  toggleBlock,
  toggleInlineSelection,
  tokenizeInline,
  transformTextChange,
  type BlockToggleKind,
  type InlineMark,
  type InlineSegment,
  type TextSelection,
} from "../../lib/richText";
import { readSettings } from "../../lib/settings";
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

/** Collapse whitespace and formatting markers for a single-line list preview. */
const previewText = (text: string) =>
  text
    .split("\n")
    .map((line) => plainInlineText(parseBlockLine(line).content))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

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
  const bottomPad = insets.bottom + sizes.tabBarHeight + 24;
  const [notes, setNotes] = useState<Note[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menuNoteId, setMenuNoteId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [sortMode, setSortMode] = useState<SortMode>("updated");
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [preview, setPreview] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [fullscreen, setFullscreen] = useState<NoteAttachment | null>(null);
  const [tagsText, setTagsText] = useState("");
  const [sel, setSel] = useState({ start: 0, end: 0 });
  const bodyRef = useRef<TextInput>(null);
  // Toolbar state. `pendingMarks` are the formats toggled on at a bare cursor:
  // they format whatever is typed next (see transformTextChange) and are
  // re-derived from the text whenever the collapsed cursor actually moves.
  const [pendingMarks, setPendingMarks] = useState<InlineMark[]>([]);
  const pendingRef = useRef<InlineMark[]>([]);
  const selRef = useRef<TextSelection>({ start: 0, end: 0 });
  const [showToolbar, setShowToolbar] = useState(true);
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
      void AsyncStorage.getItem(STORAGE_KEYS.openNoteId)
        .then((id) => {
          if (id && stored.some((note) => note.id === id && !note.deleted)) {
            setSelectedId(id);
          }
          if (id) return AsyncStorage.removeItem(STORAGE_KEYS.openNoteId);
        })
        .catch((error) => console.error("Failed to open search result", error));
    };
    void loadNotesFromStorage();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void AsyncStorage.getItem(STORAGE_KEYS.notesLayout)
      .then((value) => {
        if (value === "grid" || value === "list") setLayout(value);
      })
      .catch((error) => console.error("Failed to load notes layout", error));
  }, []);

  const setNotesLayout = (next: "grid" | "list") => {
    setLayout(next);
    void AsyncStorage.setItem(STORAGE_KEYS.notesLayout, next).catch((error) =>
      console.error("Failed to save notes layout", error),
    );
  };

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

  // Seed the tags field whenever a different note is opened.
  useEffect(() => {
    const note = notesRef.current.find((n) => n.id === selectedId);
    setTagsText(note?.tags.join(", ") ?? "");
    setPreview(false);
    setSel({ start: 0, end: 0 });
    selRef.current = { start: 0, end: 0 };
    setPending([]);
    historyRef.current.clear();
    syncHistoryState();
  }, [selectedId, setPending, syncHistoryState]);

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

  const visibleNotes = useMemo(() => {
    const filtered = notes.filter((n) => {
      if (!hasContent(n)) return false;
      if (showTrash ? !n.deleted : n.deleted) return false;
      if (!showTrash && (showArchived ? !n.archived : n.archived)) return false;
      return true;
    });
    return filtered.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sortMode === "title") {
        return (a.title.trim() || "Untitled").localeCompare(
          b.title.trim() || "Untitled",
        );
      }
      if (sortMode === "created") return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt;
    });
  }, [notes, showArchived, showTrash, sortMode]);

  const archivedCount = notes.filter((n) => n.archived && hasContent(n)).length;

  const selectNote = (id: string | null) => {
    setSelectedId(id);
  };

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

  const createNote = () => {
    const now = Date.now();
    const note: Note = {
      id: now.toString(),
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
    const tags = parseTags(tagsText);
    if (tags.join(",") !== selected.tags.join(",")) updateSelected({ tags });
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
    const newId = now.toString();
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
    const text = [note.title.trim(), note.body.trim()]
      .filter(Boolean)
      .join("\n\n");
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

  const renderNote = ({ item }: { item: Note; index: number }) => {
    const noteColor = colorForId(item.id, colors.palette);
    const firstImage = item.attachments?.find((a) => a.kind === "image");
    const pdfs = item.attachments?.filter((a) => a.kind === "pdf") ?? [];
    const images = item.attachments?.filter((a) => a.kind === "image") ?? [];
    return (
      <TouchableOpacity
        style={layout === "grid" ? { flex: 1 } : undefined}
        onPress={() => selectNote(item.id)}
        onLongPress={() => openNoteMenu(item.id)}
        delayLongPress={450}
        activeOpacity={0.7}
        accessibilityHint="Long press for pin, duplicate and delete options"
      >
        <View style={styles.noteCard}>
          <View style={{ flexDirection: "row", gap: 12 }}>
            {firstImage ? (
              <Image
                source={{ uri: absoluteUri(firstImage.uri) }}
                style={styles.noteCardThumb}
                resizeMode="cover"
              />
            ) : (
              <Ionicons
                name={pdfs.length > 0 ? "document" : "document-text"}
                size={20}
                color={noteColor}
                style={{ marginTop: 2 }}
              />
            )}
            <View style={{ flex: 1 }}>
              <View style={styles.noteCardTitleRow}>
                <Text style={styles.noteCardTitle} numberOfLines={1}>
                  {item.title.trim() || "New Note"}
                </Text>
                {item.pinned ? (
                  <Ionicons name="pin" size={15} color={colors.accent} />
                ) : null}
              </View>
              <Text style={styles.noteCardPreview} numberOfLines={2}>
                {previewText(item.body) ||
                  (pdfs[0]
                    ? pdfs[0].fileName
                    : firstImage
                      ? firstImage.fileName
                      : "No additional text")}
              </Text>
              {(pdfs.length > 0 || images.length > 0 || item.tags.length > 0) ? (
                <View style={styles.noteCardBadges}>
                  {pdfs.map((pdf) => (
                    <View key={pdf.id} style={styles.noteBadge}>
                      <Ionicons
                        name="document-text-outline"
                        size={12}
                        color={colors.muted}
                      />
                      <Text style={styles.noteBadgeText} numberOfLines={1}>
                        PDF{pdf.pageCount ? ` · ${pdf.pageCount}p` : ""}
                      </Text>
                    </View>
                  ))}
                  {images.length > 0 ? (
                    <View style={styles.noteBadge}>
                      <Ionicons
                        name="images-outline"
                        size={12}
                        color={colors.muted}
                      />
                      <Text style={styles.noteBadgeText}>
                        {images.length} image{images.length === 1 ? "" : "s"}
                      </Text>
                    </View>
                  ) : null}
                  {item.tags.slice(0, 3).map((tag) => (
                    <View key={tag} style={styles.noteTagChip}>
                      <Text style={styles.noteTagChipText}>#{tag}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              <View style={styles.noteCardMeta}>
                <Text style={styles.noteCardDate}>
                  {formatDate(item.updatedAt)}
                </Text>
                <Text style={styles.noteCardDate}>
                  {wordCount(item.body)} words
                </Text>
              </View>
            </View>
          </View>
        </View>
      </TouchableOpacity>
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
            <Text
              style={[
                styles.notePreviewCheckbox,
                parsed.checked && { color: "#7bbfa8" },
              ]}
            >
              {parsed.checked ? "☑" : "☐"}
            </Text>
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
                onPress={closeEditor}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Save and go back to notes"
              >
                <Ionicons name="chevron-back" size={26} color={colors.accent} />
              </Pressable>
              <Text style={styles.noteEditorHeaderTitle} numberOfLines={1}>
                Notes
              </Text>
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
                <Ionicons
                  name={
                    saveStatus === "saved"
                      ? "checkmark"
                      : saveStatus === "saving"
                        ? "sync-circle-outline"
                        : saveStatus === "error"
                          ? "alert-circle-outline"
                          : "save-outline"
                  }
                  size={15}
                  color={
                    saveStatus === "saved" || saveStatus === "saving"
                      ? colors.accent
                      : saveStatus === "error"
                        ? "#ffffff"
                        : colors.onAccent
                  }
                />
                <Text
                  style={[
                    styles.editorSavePillText,
                    (saveStatus === "saved" || saveStatus === "saving") &&
                      styles.editorSavePillTextSaved,
                    saveStatus === "error" && { color: "#ffffff" },
                  ]}
                >
                  {saveStatus === "saved"
                    ? "Saved"
                    : saveStatus === "saving"
                      ? "Saving..."
                      : saveStatus === "error"
                        ? "Retry"
                        : "Save"}
                </Text>
              </Pressable>
            </View>

            <TextInput
              style={styles.noteEditorTitleInput}
              placeholder="Title"
              placeholderTextColor={colors.muted}
              value={selected.title}
              onChangeText={(title) => updateSelected({ title })}
              autoFocus={false}
            />
            <View style={styles.noteTagsRow}>
              <Ionicons name="pricetag-outline" size={16} color={colors.muted} />
              <TextInput
                style={styles.noteTagsInput}
                placeholder="Tags, comma separated"
                placeholderTextColor={colors.muted}
                value={tagsText}
                onChangeText={setTagsText}
                onBlur={commitTags}
                onSubmitEditing={commitTags}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
            <View style={styles.noteEditorDivider} />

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
                      style={{
                        color: markColor(activeMarks.has("bold")),
                        fontFamily: "Inter_700Bold",
                        fontSize: 16,
                      }}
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
                      style={{
                        color: markColor(activeMarks.has("italic")),
                        fontFamily: "Inter_400Regular",
                        fontStyle: "italic",
                        fontSize: 16,
                      }}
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
                      style={{
                        color: markColor(activeMarks.has("underline")),
                        fontFamily: "Inter_400Regular",
                        textDecorationLine: "underline",
                        fontSize: 16,
                      }}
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
                      style={{
                        color: markColor(activeMarks.has("strike")),
                        fontFamily: "Inter_400Regular",
                        textDecorationLine: "line-through",
                        fontSize: 16,
                      }}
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
                      style={{
                        color: markColor(blockState.headingLevel === 1),
                        fontFamily: "Inter_700Bold",
                        fontSize: 14,
                      }}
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
                      style={{
                        color: markColor(blockState.headingLevel === 2),
                        fontFamily: "Inter_700Bold",
                        fontSize: 14,
                      }}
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
                  <Ionicons
                      name="list-outline"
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
                      style={{
                        color: markColor(blockState.numbered),
                        fontFamily: "Inter_600SemiBold",
                        fontSize: 14,
                      }}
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
                  <Ionicons
                      name="checkbox-outline"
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
                  <Ionicons
                      name="chevron-forward-outline"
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
                  <Ionicons
                      name="chevron-back-outline"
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
                  <Ionicons
                      name="backspace-outline"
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
                  <Ionicons
                      name="arrow-undo-outline"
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
                  <Ionicons
                      name="arrow-redo-outline"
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
                  <Ionicons name="image-outline" size={20} color={colors.accent} />
                </ToolbarButton>
                <ToolbarButton
                  buttonStyle={styles.noteToolbarButton}
                  activeStyle={styles.noteToolbarButtonActive}
                  label="Import PDF"
                  disabled={attaching}
                  onPress={() => void addPdf()}
                >
                  <Ionicons
                      name="document-attach-outline"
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
                  <Ionicons
                      name={preview ? "create-outline" : "eye-outline"}
                      size={20}
                      color={markColor(preview)}
                    />
                </ToolbarButton>
              </ScrollView>
            ) : null}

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
                placeholder="Start writing... (# heading, - [ ] checklist, **bold**)"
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
                        <Ionicons name="close" size={16} color="#ffffff" />
                      </Pressable>
                    </View>
                  ) : (
                    <View key={attachment.id} style={styles.noteAttachPdf}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <Ionicons name="document-text" size={22} color={colors.danger} />
                        <Text style={styles.noteAttachName} numberOfLines={1}>
                          {attachment.fileName}
                        </Text>
                        <Pressable
                          onPress={() => removeAttachment(attachment)}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${attachment.fileName}`}
                        >
                          <Ionicons name="close-circle" size={20} color={colors.muted} />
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

            <View style={styles.noteEditorFooter}>
              <Text style={styles.noteEditorMetaText}>
                {wordCount(selected.body)} words · {selected.body.length} chars
                {attaching ? " · adding file…" : ""}
              </Text>
              <Pressable
                style={[
                  styles.noteToolbarButton,
                  showToolbar && styles.noteToolbarButtonActive,
                ]}
                onPress={() => setShowToolbar((v) => !v)}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={
                  showToolbar ? "Hide formatting toolbar" : "Show formatting toolbar"
                }
                accessibilityState={{ selected: showToolbar }}
              >
                <Text
                  style={{
                    color: showToolbar ? colors.onAccent : colors.text,
                    fontFamily: "Inter_700Bold",
                    fontSize: 16,
                  }}
                >
                  Aa
                </Text>
              </Pressable>
              <Text style={styles.noteEditorMetaText}>
                Edited {formatDate(selected.updatedAt)}
              </Text>
            </View>
          </View>
        </KeyboardAvoidingView>

        <Modal
          visible={fullscreen !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setFullscreen(null)}
        >
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.92)" }}>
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
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <View style={[styles.headerSide, { width: 140 }]} />
        <Text style={styles.headerTitle}>Notes</Text>
        <View
          style={[
            styles.headerSide,
            { width: 140, flexDirection: "row", gap: 10 },
          ]}
        >
          <Pressable
            onPress={() => {
              setShowArchived((v) => !v);
              setShowTrash(false);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={
              showArchived ? "Show active notes" : "Show archived notes"
            }
            accessibilityState={{ selected: showArchived }}
          >
            <Ionicons
              name={showArchived ? "folder-open-outline" : "archive-outline"}
              size={23}
              color={showArchived ? colors.text : colors.accent}
            />
          </Pressable>
          <Pressable
            onPress={() => {
              setShowTrash((value) => !value);
              setShowArchived(false);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={showTrash ? "Show active notes" : "Show trash"}
            accessibilityState={{ selected: showTrash }}
          >
            <Ionicons
              name={showTrash ? "folder-open-outline" : "trash-outline"}
              size={23}
              color={showTrash ? colors.text : colors.accent}
            />
          </Pressable>
          <Pressable
            onPress={() => router.push("/unified-search")}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Unified search"
          >
            <Ionicons
              name="search"
              size={24}
              color={colors.accent}
            />
          </Pressable>
          <Pressable
            onPress={createNote}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="New note"
          >
            <Ionicons name="add" size={28} color={colors.accent} />
          </Pressable>
        </View>
      </View>

      {visibleNotes.length > 0 || notes.length > 0 ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 20,
            paddingBottom: 10,
          }}
        >
          <Text style={styles.noteToolbarLabel}>
            {showTrash
              ? `Trash · ${visibleNotes.length}`
              : showArchived
              ? `Archived · ${visibleNotes.length}`
              : `${visibleNotes.length} note${visibleNotes.length === 1 ? "" : "s"}`}
          </Text>
          <View style={{ flex: 1 }} />
          <Pressable
            style={styles.noteBadge}
            onPress={() => setNotesLayout(layout === "grid" ? "list" : "grid")}
            accessibilityRole="button"
            accessibilityLabel={layout === "grid" ? "Use list layout" : "Use grid layout"}
          >
            <Ionicons
              name={layout === "grid" ? "list-outline" : "grid-outline"}
              size={16}
              color={colors.accent}
            />
          </Pressable>
          {SORT_OPTIONS.map((option) => {
            const active = sortMode === option.key;
            return (
              <Pressable
                key={option.key}
                style={[
                  styles.noteBadge,
                  active && { backgroundColor: colors.accent },
                ]}
                onPress={() => setSortMode(option.key)}
                accessibilityRole="button"
                accessibilityLabel={`Sort by ${option.label}`}
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[
                    styles.noteBadgeText,
                    active && { color: colors.onAccent },
                  ]}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {notes.length === 0 ? (
        <View style={styles.centered}>
          <Ionicons name="document-text-outline" size={56} color={colors.muted} />
          <Text style={[styles.stubText, { marginTop: 14 }]}>
            {"Let's create your first note"}
          </Text>
          <Text style={[styles.stubText, { marginTop: 6 }]}>
            Text, checklists, photos and PDFs — all in one place.
          </Text>
          <Pressable
            style={[styles.modalButton, styles.saveButton, { marginTop: 16 }]}
            onPress={createNote}
            accessibilityRole="button"
            accessibilityLabel="Create your first note"
          >
            <Text style={[styles.modalButtonText, styles.saveButtonText]}>
              New note
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          key={layout}
          data={visibleNotes}
          keyExtractor={(item) => item.id}
          numColumns={layout === "grid" ? 2 : 1}
          columnWrapperStyle={
            layout === "grid"
              ? { gap: 10, paddingHorizontal: 20 }
              : undefined
          }
          contentContainerStyle={[
            styles.noteListContent,
            { paddingBottom: bottomPad },
          ]}
          renderItem={renderNote}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={styles.stubText}>
                {showTrash
                  ? "Trash is empty"
                  : showArchived
                  ? archivedCount === 0
                    ? "No archived notes"
                    : "No archived notes match"
                  : "No matching notes"}
              </Text>
            </View>
          }
        />
      )}

      <Modal
        visible={menuNote !== null}
        transparent
        animationType="fade"
        onRequestClose={closeNoteMenu}
      >
        <View style={styles.noteMenuOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeNoteMenu}
            accessibilityRole="button"
            accessibilityLabel="Close note menu"
          />
          {menuNote ? (
            <View
              style={[
                styles.noteMenuSheet,
                { paddingBottom: insets.bottom + 16 },
              ]}
            >
              <View style={styles.noteMenuHandle} />

              <View style={styles.noteMenuPreview}>
                <Ionicons
                  name="document-text"
                  size={20}
                  color={colors.accent}
                />
                <View style={{ flex: 1 }}>
                  <View style={styles.noteMenuTitleRow}>
                    <Text style={styles.noteMenuTitle} numberOfLines={1}>
                      {menuNote.title.trim() || "New Note"}
                    </Text>
                    {menuNote.pinned ? (
                      <Ionicons name="pin" size={14} color={colors.accent} />
                    ) : null}
                  </View>
                  <Text style={styles.noteMenuPreviewText} numberOfLines={1}>
                    {previewText(menuNote.body) || "No additional text"}
                  </Text>
                </View>
              </View>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuAction,
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
                onPress={() => togglePinned(menuNote.id)}
                accessibilityRole="button"
                accessibilityLabel={menuNote.pinned ? "Unpin note" : "Pin note"}
              >
                <Ionicons
                  name={menuNote.pinned ? "pin" : "pin-outline"}
                  size={22}
                  color={colors.accent}
                />
                <Text style={styles.noteMenuActionText}>
                  {menuNote.pinned ? "Unpin note" : "Pin note"}
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuAction,
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
                onPress={() => void duplicateNote(menuNote.id)}
                accessibilityRole="button"
                accessibilityLabel="Duplicate note"
              >
                <Ionicons name="copy-outline" size={22} color={colors.accent} />
                <Text style={styles.noteMenuActionText}>Duplicate note</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuAction,
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
                onPress={() => toggleArchived(menuNote.id)}
                accessibilityRole="button"
                accessibilityLabel={
                  menuNote.archived ? "Unarchive note" : "Archive note"
                }
              >
                <Ionicons
                  name={menuNote.archived ? "archive" : "archive-outline"}
                  size={22}
                  color={colors.accent}
                />
                <Text style={styles.noteMenuActionText}>
                  {menuNote.archived ? "Unarchive note" : "Archive note"}
                </Text>
              </Pressable>

              {menuNote.deleted ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.noteMenuAction,
                    pressed && { backgroundColor: colors.surfaceAlt },
                  ]}
                  onPress={() => restoreNote(menuNote.id)}
                  accessibilityRole="button"
                  accessibilityLabel="Restore note"
                >
                  <Ionicons name="refresh-outline" size={22} color={colors.accent} />
                  <Text style={styles.noteMenuActionText}>Restore note</Text>
                </Pressable>
              ) : null}

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuAction,
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
                onPress={() => void shareNote(menuNote)}
                accessibilityRole="button"
                accessibilityLabel="Share note text"
              >
                <Ionicons name="share-outline" size={22} color={colors.accent} />
                <Text style={styles.noteMenuActionText}>Share text</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuAction,
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
                onPress={() => void deleteNote(menuNote.id)}
                accessibilityRole="button"
                accessibilityLabel={
                  menuNote.deleted ? "Delete note permanently" : "Move note to Trash"
                }
              >
                <Ionicons
                  name="trash-outline"
                  size={22}
                  color={colors.danger}
                />
                <Text
                  style={[styles.noteMenuActionText, { color: colors.danger }]}
                >
                  {menuNote.deleted ? "Delete permanently" : "Move to Trash"}
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuCancel,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={closeNoteMenu}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <Text style={styles.noteMenuCancelText}>Cancel</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}
