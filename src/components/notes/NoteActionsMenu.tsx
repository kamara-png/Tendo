import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseBlockLine, plainInlineText } from "../../lib/richText";
import type { Note } from "../../lib/storage";
import { useAppTheme } from "../../theme";
import NoteIcon, { type NoteIconName } from "./NoteIcon";

type Props = {
  note: Note | null;
  onClose: () => void;
  onTogglePin: (id: string) => void;
  onDuplicate: (id: string) => void;
  onToggleArchive: (id: string) => void;
  onRestore: (id: string) => void;
  onShare: (note: Note) => void;
  onDelete: (id: string) => void;
};

function NoteActionsMenu({
  note,
  onClose,
  onTogglePin,
  onDuplicate,
  onToggleArchive,
  onRestore,
  onShare,
  onDelete,
}: Props) {
  const { colors, styles } = useAppTheme();
  const insets = useSafeAreaInsets();
  const preview = note?.body
    .split("\n")
    .map((line) => plainInlineText(parseBlockLine(line).content))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  const action = (
    icon: NoteIconName,
    label: string,
    onPress: () => void,
    destructive = false,
    active = false,
  ) => (
    <Pressable
      style={({ pressed }) => [
        styles.noteMenuAction,
        pressed && { backgroundColor: colors.surfaceAlt },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <NoteIcon
        name={icon}
        size={21}
        color={destructive ? colors.danger : colors.accent}
        active={active}
      />
      <Text
        style={[
          styles.noteMenuActionText,
          destructive && { color: colors.danger },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );

  return (
    <Modal
      visible={note !== null}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.noteMenuOverlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close note menu"
        />
        {note ? (
          <View
            style={[
              styles.noteMenuSheet,
              { paddingBottom: insets.bottom + 16 },
            ]}
          >
            <View style={styles.noteMenuHandle} />
            <View style={styles.noteMenuPreview}>
              <NoteIcon name="note" size={20} color={colors.accent} active />
              <View style={{ flex: 1 }}>
                <View style={styles.noteMenuTitleRow}>
                  <Text style={styles.noteMenuTitle} numberOfLines={1}>
                    {note.title.trim() || "Untitled note"}
                  </Text>
                  {note.pinned ? (
                    <NoteIcon name="pin" size={14} color={colors.accent} active />
                  ) : null}
                </View>
                <Text style={styles.noteMenuPreviewText} numberOfLines={1}>
                  {preview || "No additional text"}
                </Text>
              </View>
            </View>
            {action(
              "pin",
              note.pinned ? "Unpin note" : "Pin note",
              () => onTogglePin(note.id),
              false,
              note.pinned,
            )}
            {action("duplicate", "Duplicate note", () =>
              onDuplicate(note.id),
            )}
            {action(
              "archive",
              note.archived ? "Unarchive note" : "Archive note",
              () => onToggleArchive(note.id),
              false,
              note.archived,
            )}
            {note.deleted
              ? action("restore", "Restore note", () =>
                  onRestore(note.id),
                )
              : null}
            {action("share", "Share note text", () => onShare(note))}
            {action(
              "delete",
              note.deleted ? "Delete permanently" : "Move to Trash",
              () => onDelete(note.id),
              true,
            )}
            <Pressable
              style={({ pressed }) => [
                styles.noteMenuCancel,
                pressed && { opacity: 0.75 },
              ]}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <Text style={styles.noteMenuCancelText}>Cancel</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

export default NoteActionsMenu;
