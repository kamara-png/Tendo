import { Ionicons } from "@expo/vector-icons";
import { memo } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { absoluteUri } from "../../lib/noteAttachments";
import { parseBlockLine, plainInlineText } from "../../lib/richText";
import type { Note } from "../../lib/storage";
import { useAppTheme } from "../../theme";

type Props = {
  note: Note;
  first: boolean;
  last: boolean;
  onPress: () => void;
  onLongPress: () => void;
};

function NoteListRow({ note, first, last, onPress, onLongPress }: Props) {
  const { colors, styles } = useAppTheme();
  const attachment = note.attachments[0];
  const preview = note.body
    .split("\n")
    .map((line) => plainInlineText(parseBlockLine(line).content))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  return (
    <Pressable
      style={[
        styles.notesListRow,
        first && styles.notesListRowFirst,
        last && styles.notesListRowLast,
      ]}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={450}
      android_ripple={{ color: colors.surfaceAlt }}
      accessibilityRole="button"
      accessibilityLabel={`Open ${note.title.trim() || "Untitled note"}`}
      accessibilityHint="Long press for note actions"
    >
      {attachment?.kind === "image" ? (
        <Image
          source={{ uri: absoluteUri(attachment.uri) }}
          style={styles.notesRowThumbnail}
          resizeMode="cover"
        />
      ) : attachment ? (
        <View style={styles.notesRowAttachmentIcon}>
          <Ionicons
            name="document-text-outline"
            size={20}
            color={colors.accent}
          />
        </View>
      ) : null}
      <View style={styles.notesRowContent}>
        <View style={styles.notesRowTitleLine}>
          <Text style={styles.notesRowTitle} numberOfLines={1}>
            {note.title.trim() || "Untitled note"}
          </Text>
          {note.pinned ? (
            <Ionicons name="pin" size={14} color={colors.accent} />
          ) : null}
        </View>
        <Text style={styles.notesRowPreview} numberOfLines={1}>
          {preview || attachment?.fileName || "No additional text"}
        </Text>
        <View style={styles.notesRowMetaLine}>
          <Text style={styles.notesRowMeta} numberOfLines={1}>
            {new Date(note.updatedAt).toLocaleString([], {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </Text>
          {note.tags[0] ? (
            <Text style={styles.notesRowTag} numberOfLines={1}>
              #{note.tags[0]}
            </Text>
          ) : null}
        </View>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.muted} />
    </Pressable>
  );
}

export default memo(NoteListRow);
