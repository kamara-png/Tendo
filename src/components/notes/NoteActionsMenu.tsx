import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseBlockLine, plainInlineText } from "../../lib/richText";
import type { Note } from "../../lib/storage";
import { useAppTheme } from "../../theme";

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
    icon: ComponentProps<typeof Ionicons>["name"],
    label: string,
    onPress: () => void,
    destructive = false,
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
      <Ionicons
        name={icon}
        size={22}
        color={destructive ? colors.danger : colors.accent}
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
              <Ionicons
                name="document-text"
                size={20}
                color={colors.accent}
              />
              <View style={{ flex: 1 }}>
                <View style={styles.noteMenuTitleRow}>
                  <Text style={styles.noteMenuTitle} numberOfLines={1}>
                    {note.title.trim() || "Untitled note"}
                  </Text>
                  {note.pinned ? (
                    <Ionicons name="pin" size={14} color={colors.accent} />
                  ) : null}
                </View>
                <Text style={styles.noteMenuPreviewText} numberOfLines={1}>
                  {preview || "No additional text"}
                </Text>
              </View>
            </View>
            {action(
              note.pinned ? "pin" : "pin-outline",
              note.pinned ? "Unpin note" : "Pin note",
              () => onTogglePin(note.id),
            )}
            {action("copy-outline", "Duplicate note", () =>
              onDuplicate(note.id),
            )}
            {action(
              note.archived ? "archive" : "archive-outline",
              note.archived ? "Unarchive note" : "Archive note",
              () => onToggleArchive(note.id),
            )}
            {note.deleted
              ? action("refresh-outline", "Restore note", () =>
                  onRestore(note.id),
                )
              : null}
            {action("share-outline", "Share note text", () => onShare(note))}
            {action(
              "trash-outline",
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
