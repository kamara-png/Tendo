import { Ionicons } from "@expo/vector-icons";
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

export type NotesSection = {
  key: string;
  title: string;
  data: Note[];
};

type Props = {
  title: string;
  sections: NotesSection[];
  noteCount: number;
  emptyText: string;
  onBack: () => void;
  onOptions: () => void;
  onCreate: () => void;
  onOpenNote: (id: string) => void;
  onNoteOptions: (id: string) => void;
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
    return (
      <Pressable
        style={styles.notesListSectionHeader}
        onPress={() => toggleSection(section.key)}
        accessibilityRole="button"
        accessibilityState={{ expanded: !isCollapsed }}
        accessibilityLabel={`${section.title}, ${sectionCount} notes`}
      >
        <Text style={styles.notesSectionTitle}>{section.title}</Text>
        <Text style={styles.notesSectionCount}>{sectionCount}</Text>
        <Ionicons
          name={isCollapsed ? "chevron-down" : "chevron-up"}
          size={17}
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
          <Ionicons name="chevron-back" size={22} color={colors.accent} />
          <Text style={styles.notesBackText}>Notes</Text>
        </Pressable>
        <Text style={styles.notesListTitle} numberOfLines={1}>
          {title}
        </Text>
        <Pressable
          style={styles.notesHeaderButton}
          onPress={onOptions}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="List options"
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={22}
            color={colors.accent}
          />
        </Pressable>
      </View>
      <SectionList
        sections={visibleSections}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.notesListContent,
          { paddingBottom: insets.bottom + sizes.tabBarHeight + 112 },
        ]}
        stickySectionHeadersEnabled={false}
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
              onPress={() => onOpenNote(item.id)}
              onLongPress={() => onNoteOptions(item.id)}
            />
          </Animated.View>
        )}
        ListEmptyComponent={
          <View style={styles.notesListEmpty}>
            <Ionicons
              name="document-text-outline"
              size={42}
              color={colors.muted}
            />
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
        android_ripple={{ color: colors.onAccent }}
        accessibilityRole="button"
        accessibilityLabel="Create a new note"
      >
        <Ionicons name="add" size={24} color={colors.onAccent} />
        <Text style={styles.notesFabText}>New note</Text>
      </Pressable>
    </Animated.View>
  );
}
