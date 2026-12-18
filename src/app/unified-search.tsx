import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  loadHabits,
  loadNotes,
  loadStreaks,
  STORAGE_KEYS,
  type Habit,
  type Note,
  type Streak,
} from "../lib/storage";
import {
  searchTodosNotesAndStreaks,
  type UnifiedSearchResult,
} from "../lib/unifiedSearch";
import { useAppTheme } from "../theme";

export default function UnifiedSearchScreen() {
  const router = useRouter();
  const { colors, styles } = useAppTheme();
  const [query, setQuery] = useState("");
  const [todos, setTodos] = useState<Habit[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [streaks, setStreaks] = useState<Streak[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void Promise.all([
      loadHabits({ throwOnError: true }),
      loadNotes({ throwOnError: true }),
      loadStreaks({ throwOnError: true }),
    ])
      .then(([nextTodos, nextNotes, nextStreaks]) => {
        setTodos(nextTodos);
        setNotes(nextNotes);
        setStreaks(nextStreaks);
      })
      .catch((error) => console.error("Failed to load unified search data", error))
      .finally(() => setLoaded(true));
  }, []);

  const results = useMemo(
    () => searchTodosNotesAndStreaks(query, todos, notes, streaks),
    [query, todos, notes, streaks],
  );

  const openResult = (result: UnifiedSearchResult) => {
    if (result.type === "todo") {
      router.push("/(tabs)");
    } else if (result.type === "streak") {
      router.push("/(tabs)/streaks");
    } else {
      void AsyncStorage.setItem(STORAGE_KEYS.openNoteId, result.sourceId).then(
        () => router.push("/(tabs)/notes"),
      );
    }
  };

  const iconFor = (type: UnifiedSearchResult["type"]) => {
    if (type === "todo") return "checkbox-outline";
    if (type === "streak") return "flame-outline";
    if (type === "label") return "pricetag-outline";
    if (type === "checklist") return "checkbox";
    return "document-text-outline";
  };

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={26} color={colors.accent} />
        </Pressable>
        <Text style={styles.headerTitle}>Unified Search</Text>
        <View style={{ width: 26 }} />
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          marginHorizontal: 20,
          marginBottom: 12,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 12,
          height: 48,
        }}
      >
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput
          style={{ flex: 1, color: colors.text, fontSize: 16 }}
          placeholder="Search todos, notes, labels and streaks"
          placeholderTextColor={colors.muted}
          value={query}
          onChangeText={setQuery}
          autoFocus
          autoCapitalize="none"
        />
        {query ? (
          <Pressable onPress={() => setQuery("")} hitSlop={8}>
            <Ionicons name="close-circle" size={20} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>

      {!loaded ? (
        <View style={styles.centered}>
          <Text style={styles.stubText}>Loading…</Text>
        </View>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={styles.stubText}>
                {query.trim() ? "No matching results" : "Search across Tendo"}
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => openResult(item)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
                paddingVertical: 14,
              }}
              accessibilityRole="button"
            >
              <Ionicons
                name={iconFor(item.type)}
                size={22}
                color={colors.accent}
              />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontWeight: "700" }} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={{ color: colors.muted, marginTop: 3, fontSize: 12 }}>
                  {item.type.toUpperCase()} · {item.detail}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          )}
        />
      )}
    </SafeAreaView>
  );
}
