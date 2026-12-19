import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useMemo, useState } from "react";
import {
  Pressable,
  SectionList,
  Text,
  View,
  type SectionListData,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Note } from "../../lib/storage";
import { sizes } from "../../styles/styles";
import { useAppTheme } from "../../theme";
import NoteListRow from "./NoteListRow";
import NoteIcon from "./NoteIcon";

export type NotesSection = {
  key: string;
  title: string;
  data: Note[];
};

export type BulkAction = "pin" | "archive" | "share" | "delete" | "restore";

type Props = {
  title: string;
  sections: NotesSection[];
  noteCount: number;
  emptyText: string;
  isTrash?: boolean;
  selectionMode?: boolean;
  selectedIds?: Set<string>;
  onBack: () => void;
  onOptions: () => void;
  onCreate: () => void;
  onOpenNote: (id: string) => void;
  onNoteOptions: (id: string) => void;
  onToggleSelectionMode?: () => void;
  onToggleSelect?: (id: string) => void;
  onBulkAction?: (action: BulkAction) => void;
};

export default function NotesList({
  title,
  sections,
  noteCount,
  emptyText,
  onBack,
  onOptions,
  onCreate,
  onOpenNote,
  onNoteOptions,
  isTrash,
  selectionMode = false,
  selectedIds,
  onToggleSelectionMode,
  onToggleSelect,
  onBulkAction,
}: Props) {
  const { colors, styles } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const visibleSections = useMemo(
    () =>
      sections.map((section) => ({
        ...section,
        data: collapsed.has(section.key) ? [] : section.data,
      })),
    [collapsed, sections],
  );

  const toggleSection = (key: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderSectionHeader = ({
    section,
  }: {
    section: SectionListData<Note, NotesSection>;
  }) => {
    const isCollapsed = collapsed.has(section.key);
    const sectionCount =
      sections.find((item) => item.key === section.key)?.data.length ?? 0;
    if (!section.title) return <View />;
    return (
      <Pressable
        style={[styles.notesListSectionHeader, { backgroundColor: colors.background }]}
        onPress={() => toggleSection(section.key)}
        accessibilityRole="button"
        accessibilityState={{ expanded: !isCollapsed }}
        accessibilityLabel={`${section.title}, ${sectionCount} notes`}
      >
        <Text style={styles.notesSectionTitle}>{section.title}</Text>
        <Text style={styles.notesSectionCount}>{sectionCount}</Text>
        <NoteIcon
          name={isCollapsed ? "expand" : "collapse"}
          size={16}
          color={colors.muted}
        />
      </Pressable>
    );
  };

  return (
    <Animated.View
      style={styles.container}
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
    >
      <View style={styles.notesListTopBar}>
        <Pressable
          style={styles.notesBackButton}
          onPress={onBack}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Back to Notes"
        >
          <NoteIcon name="back" size={22} color={colors.accent} />
          <Text style={styles.notesBackText}>Notes</Text>
        </Pressable>
        <Text style={styles.notesListTitle} numberOfLines={1}>
          {selectionMode
            ? `${selectedIds?.size ?? 0} Selected`
            : title}
        </Text>
        {onToggleSelectionMode ? (
          <Pressable
            style={styles.notesBulkButton}
            onPress={onToggleSelectionMode}
            accessibilityRole="button"
            accessibilityLabel={selectionMode ? "Done selecting" : "Select notes"}
          >
            <Text style={styles.notesBulkButtonText}>
              {selectionMode ? "Done" : "Select"}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          style={styles.notesHeaderButton}
          onPress={onOptions}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="List options"
        >
          <NoteIcon name="options" size={22} color={colors.accent} />
        </Pressable>
      </View>
      <SectionList
        sections={visibleSections}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.notesListContent,
          { paddingBottom: insets.bottom + sizes.tabBarHeight + 112 },
        ]}
        stickySectionHeadersEnabled
        renderSectionHeader={renderSectionHeader}
        renderItem={({ item, index, section }) => (
          <Animated.View
            entering={FadeIn.duration(100)}
            exiting={FadeOut.duration(100)}
          >
            <NoteListRow
              note={item}
              first={index === 0}
              last={index === section.data.length - 1}
              selectionMode={selectionMode}
              selected={selectedIds?.has(item.id) ?? false}
              onPress={() =>
                selectionMode ? onToggleSelect?.(item.id) : onOpenNote(item.id)
              }
              onLongPress={() => onNoteOptions(item.id)}
            />
          </Animated.View>
        )}
        ListEmptyComponent={
          <View style={styles.notesListEmpty}>
            <NoteIcon name="note" size={56} color={colors.muted} />
            <Text style={styles.notesEmptyTitle}>{emptyText}</Text>
            <Text style={styles.notesEmptyBody}>
              Notes you create will be saved here.
            </Text>
          </View>
        }
        ListFooterComponent={
          noteCount > 0 ? (
            <Text style={styles.notesListFooter}>
              {noteCount} {noteCount === 1 ? "Note" : "Notes"}
            </Text>
          ) : null
        }
      />
      <Pressable
        style={[
          styles.notesFab,
          { bottom: insets.bottom + sizes.tabBarHeight + 18 },
        ]}
        onPress={onCreate}
        android_ripple={{ color: colors.surfaceAlt }}
        accessibilityRole="button"
        accessibilityLabel="Create a new note"
      >
        <NoteIcon name="create" size={26} color={colors.accent} />
      </Pressable>
      {selectionMode ? (
        <View
          style={[
            styles.notesBulkBar,
            {
              position: "absolute",
              left: 0,
              right: 0,
              bottom: insets.bottom + sizes.tabBarHeight + 8,
            },
          ]}
        >
          {isTrash ? (
            <>
              <Pressable
                style={styles.notesBulkButton}
                disabled={!selectedIds?.size}
                onPress={() => onBulkAction?.("restore")}
                accessibilityRole="button"
                accessibilityLabel="Restore selected notes"
              >
                <Text style={styles.notesBulkButtonText}>Restore</Text>
              </Pressable>
              <Pressable
                style={styles.notesBulkButton}
                disabled={!selectedIds?.size}
                onPress={() => onBulkAction?.("delete")}
                accessibilityRole="button"
                accessibilityLabel="Delete selected notes permanently"
              >
                <Text style={[styles.notesBulkButtonText, styles.notesBulkButtonTextDanger]}>
                  Delete
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                style={styles.notesBulkButton}
                disabled={!selectedIds?.size}
                onPress={() => onBulkAction?.("pin")}
                accessibilityRole="button"
                accessibilityLabel="Pin selected notes"
              >
                <Text style={styles.notesBulkButtonText}>Pin</Text>
              </Pressable>
              <Pressable
                style={styles.notesBulkButton}
                disabled={!selectedIds?.size}
                onPress={() => onBulkAction?.("archive")}
                accessibilityRole="button"
                accessibilityLabel="Archive selected notes"
              >
                <Text style={styles.notesBulkButtonText}>Archive</Text>
              </Pressable>
              <Pressable
                style={styles.notesBulkButton}
                disabled={!selectedIds?.size}
                onPress={() => onBulkAction?.("share")}
                accessibilityRole="button"
                accessibilityLabel="Share selected notes"
              >
                <Text style={styles.notesBulkButtonText}>Share</Text>
              </Pressable>
              <Pressable
                style={styles.notesBulkButton}
                disabled={!selectedIds?.size}
                onPress={() => onBulkAction?.("delete")}
                accessibilityRole="button"
                accessibilityLabel="Move selected notes to trash"
              >
                <Text style={[styles.notesBulkButtonText, styles.notesBulkButtonTextDanger]}>
                  Trash
                </Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}
    </Animated.View>
  );
}
