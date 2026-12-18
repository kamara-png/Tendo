import { Ionicons } from "@expo/vector-icons";
import Animated, {
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Note } from "../../lib/storage";
import { sizes } from "../../styles/styles";
import { useAppTheme } from "../../theme";
import NoteListRow from "./NoteListRow";

type Collection = {
  id: "all" | "pinned" | "archive";
  title: string;
  count: number;
  icon: "document-text-outline" | "pin-outline" | "archive-outline";
};

type Props = {
  collections: Collection[];
  tags: string[];
  results: Note[];
  query: string;
  resultCount: number;
  onQueryChange: (value: string) => void;
  onCollectionPress: (id: Collection["id"]) => void;
  onTagPress: (tag: string | null) => void;
  onShowSearchResults: () => void;
  onOpenNote: (id: string) => void;
  onNoteOptions: (id: string) => void;
  onCreate: () => void;
  onOptions: () => void;
  onUnifiedSearch: () => void;
};

export default function NotesHome({
  collections,
  tags,
  results,
  query,
  resultCount,
  onQueryChange,
  onCollectionPress,
  onTagPress,
  onShowSearchResults,
  onOpenNote,
  onNoteOptions,
  onCreate,
  onOptions,
  onUnifiedSearch,
}: Props) {
  const { colors, styles } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [input, setInput] = useState(query);
  const scrollY = useSharedValue(0);

  useEffect(() => {
    const timer = setTimeout(() => onQueryChange(input), 250);
    return () => clearTimeout(timer);
  }, [input, onQueryChange]);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });
  const largeTitleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 52], [1, 0], Extrapolation.CLAMP),
    height: interpolate(scrollY.value, [0, 52], [52, 0], Extrapolation.CLAMP),
    transform: [
      {
        translateY: interpolate(
          scrollY.value,
          [0, 52],
          [0, -16],
          Extrapolation.CLAMP,
        ),
      },
    ],
  }));
  const compactTitleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [24, 64], [0, 1], Extrapolation.CLAMP),
  }));

  const hasQuery = input.trim().length > 0;
  const resultsReady = input.trim() === query.trim();

  return (
    <Animated.View
      style={styles.container}
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
    >
      <View style={styles.notesHomeTopBar}>
        <Animated.Text style={[styles.notesCompactTitle, compactTitleStyle]}>
          Notes
        </Animated.Text>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable
            style={styles.notesHeaderButton}
            onPress={onUnifiedSearch}
            accessibilityRole="button"
            accessibilityLabel="Search all Tendo"
          >
            <Ionicons name="search" size={21} color={colors.accent} />
          </Pressable>
          <Pressable
            style={styles.notesHeaderButton}
            onPress={onOptions}
            accessibilityRole="button"
            accessibilityLabel="Notes options"
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={22}
              color={colors.accent}
            />
          </Pressable>
        </View>
      </View>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.notesHomeContent}
      >
        <Animated.View style={[styles.notesLargeTitleWrap, largeTitleStyle]}>
          <Text style={styles.notesLargeTitle}>Notes</Text>
        </Animated.View>

        <View style={styles.notesSearchField}>
          <Ionicons name="search" size={19} color={colors.muted} />
          <TextInput
            style={styles.notesSearchInput}
            placeholder="Search notes"
            placeholderTextColor={colors.muted}
            value={input}
            onChangeText={setInput}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search notes by title, content, or tag"
          />
          {input ? (
            <Pressable
              onPress={() => setInput("")}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
            >
              <Ionicons name="close-circle" size={19} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>

        {hasQuery ? (
          <>
            <View style={styles.notesSearchCountRow}>
              <Text style={styles.notesSectionTitle}>Search results</Text>
              <Text style={styles.notesSectionCount}>
                {resultsReady ? resultCount : "Searching…"}
              </Text>
            </View>
            {(resultsReady ? results : []).map((note, index) => (
              <NoteListRow
                key={note.id}
                note={note}
                first={index === 0}
                last={index === results.length - 1 && resultCount <= results.length}
                onPress={() => onOpenNote(note.id)}
                onLongPress={() => onNoteOptions(note.id)}
              />
            ))}
            {resultsReady && resultCount === 0 ? (
              <Text style={styles.notesSearchEmpty}>
                No notes match that search.
              </Text>
            ) : null}
            {resultCount > results.length ? (
              <Pressable
                style={styles.notesShowAllResults}
                onPress={onShowSearchResults}
                accessibilityRole="button"
              >
                <Text style={styles.notesShowAllResultsText}>
                  Show all {resultCount} results
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={colors.accent}
                />
              </Pressable>
            ) : null}
          </>
        ) : null}

        <View style={styles.notesCollectionCard}>
          {collections.map((collection, index) => (
            <Pressable
              key={collection.id}
              style={[
                styles.notesCollectionRow,
                index < collections.length - 1 && styles.notesCollectionDivider,
              ]}
              onPress={() => onCollectionPress(collection.id)}
              android_ripple={{ color: colors.surfaceAlt }}
              accessibilityRole="button"
              accessibilityLabel={`${collection.title}, ${collection.count} notes`}
            >
              <View style={styles.notesCollectionIcon}>
                <Ionicons
                  name={collection.icon}
                  size={20}
                  color={colors.accent}
                />
              </View>
              <Text style={styles.notesCollectionTitle}>{collection.title}</Text>
              <Text style={styles.notesCollectionCount}>{collection.count}</Text>
              <Ionicons
                name="chevron-forward"
                size={17}
                color={colors.muted}
              />
            </Pressable>
          ))}
        </View>

        <View style={styles.notesSectionHeader}>
          <Text style={styles.notesSectionTitle}>Tags</Text>
          <Text style={styles.notesSectionCount}>{tags.length}</Text>
        </View>
        <View style={styles.notesTagsWrap}>
          <Pressable
            style={[styles.noteTagChip, styles.notesAllTagsChip]}
            onPress={() => onTagPress(null)}
            accessibilityRole="button"
            accessibilityLabel="Show all notes"
          >
            <Text style={[styles.noteTagChipText, styles.notesAllTagsText]}>
              All Tags
            </Text>
          </Pressable>
          {tags.map((tag) => (
            <Pressable
              key={tag}
              style={styles.noteTagChip}
              onPress={() => onTagPress(tag)}
              accessibilityRole="button"
              accessibilityLabel={`Filter by ${tag}`}
            >
              <Text style={styles.noteTagChipText}>#{tag}</Text>
            </Pressable>
          ))}
          {tags.length === 0 ? (
            <Text style={styles.notesNoTagsText}>
              Tags you add to notes will appear here.
            </Text>
          ) : null}
        </View>
      </Animated.ScrollView>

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
