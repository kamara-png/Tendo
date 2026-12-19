import { memo } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { absoluteUri } from "../../lib/noteAttachments";
import { formatNoteListDate } from "../../lib/notesGrouping";
import { checklistProgress, parseBlockLine, plainInlineText } from "../../lib/richText";
import type { Note } from "../../lib/storage";
import { useAppTheme } from "../../theme";
import NoteIcon from "./NoteIcon";

type Props = {
  note: Note;
  first: boolean;
  last: boolean;
  selected?: boolean;
  selectionMode?: boolean;
  onPress: () => void;
  onLongPress: () => void;
};

function NoteListRow({ note, first, last, selected, selectionMode, onPress, onLongPress }: Props) {
  const { colors, styles } = useAppTheme();
  const attachment = note.attachments[0];
  const preview = note.body
    .split("\n")
    .map((line) => plainInlineText(parseBlockLine(line).content))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const progress = checklistProgress(note.body);
  const dateTs = note.deleted ? (note.deletedAt ?? note.updatedAt) : note.updatedAt;

  return (
    <Pressable
      style={[
        styles.notesListRow,
        first && styles.notesListRowFirst,
        last && styles.notesListRowLast,
      ]}
      onPress={onPress}
      onLongPress={selectionMode ? undefined : onLongPress}
      delayLongPress={450}
      android_ripple={{ color: colors.surfaceAlt }}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={`Open ${note.title.trim() || "Untitled note"}`}
      accessibilityHint={selectionMode ? undefined : "Long press for note actions"}
    >
      {selectionMode ? (
        <View style={styles.notesSelectIndicator}>
          <NoteIcon
            name={selected ? "selected" : "select"}
            size={24}
            color={selected ? colors.accent : colors.muted}
          />
        </View>
      ) : null}
      <View style={styles.notesRowContent}>
        <View style={styles.notesRowTitleLine}>
          <Text style={styles.notesRowTitle} numberOfLines={1}>
            {note.title.trim() || "Untitled note"}
          </Text>
          {note.pinned ? <NoteIcon name="pin" size={14} color={colors.accent} /> : null}
        </View>
        <Text numberOfLines={1}>
          <Text style={styles.notesRowDate}>{formatNoteListDate(dateTs)}</Text>
          <Text style={styles.notesRowPreview}>
            {"  •  "}
            {preview || attachment?.fileName || "No additional text"}
            {progress.total > 0 ? `  •  ${progress.done}/${progress.total} done` : ""}
          </Text>
          {note.tags[0] ? <Text style={styles.notesRowTag}>{`  •  #${note.tags[0]}`}</Text> : null}
        </Text>
      </View>
      {attachment?.kind === "image" ? (
        <Image
          source={{ uri: absoluteUri(attachment.uri) }}
          style={styles.notesRowThumbnail}
          resizeMode="cover"
        />
      ) : attachment ? (
        <View style={styles.notesRowAttachmentIcon}>
          <NoteIcon name="note" size={22} color={colors.accent} />
        </View>
      ) : null}
    </Pressable>
  );
}

export default memo(NoteListRow);
