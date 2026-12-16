import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { sizes } from "../../styles/styles";
import { colorForId } from "../../lib/colors";
import { dayKey, todayKey } from "../../lib/dates";
import { successFeedback, tapFeedback } from "../../lib/haptics";
import { currentStreak, longestStreak, streakTier } from "../../lib/streaks";
import {
  DEFAULT_STREAK_ICON,
  STREAK_ICONS,
  streakIconFor,
  type StreakIconKey,
} from "../../lib/streakIcons";
import { readSettings } from "../../lib/settings";
import {
  loadStreaks,
  saveStreaks,
  subscribeStorageChanges,
  type Streak,
} from "../../lib/storage";
import { useAppTheme } from "../../theme";

const WEEK_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SUNDAY_WEEK_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const getWeekDays = (mondayStart: boolean) => {
  const today = new Date();
  const weekdayOffset = mondayStart
    ? (today.getDay() + 6) % 7
    : today.getDay();
  const start = new Date(today);
  start.setDate(today.getDate() - weekdayOffset);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
};

export default function StreaksScreen() {
  const { colors, styles } = useAppTheme();
  const insets = useSafeAreaInsets();
  const bottomPad = insets.bottom + sizes.tabBarHeight + 24;
  const [streaks, setStreaks] = useState<Streak[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [weekStartsMonday, setWeekStartsMonday] = useState(true);

  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [inputText, setInputText] = useState("");
  const [selectedIcon, setSelectedIcon] =
    useState<StreakIconKey>(DEFAULT_STREAK_ICON);
  const [menuStreakId, setMenuStreakId] = useState<string | null>(null);

  const weekDays = useMemo(
    () => getWeekDays(weekStartsMonday),
    [weekStartsMonday],
  );
  const weekLabels = weekStartsMonday ? WEEK_LABELS : SUNDAY_WEEK_LABELS;
  const today = todayKey();

  // Hero numbers, recomputed from the live streak state.
  const summary = useMemo(() => {
    const doneToday = streaks.filter((s) => s.checks.includes(today)).length;
    let best: Streak | null = null;
    let bestCurrent = 0;
    for (const s of streaks) {
      const now = currentStreak(s.checks);
      if (now > bestCurrent) {
        bestCurrent = now;
        best = s;
      }
    }
    const totalCheckins = streaks.reduce((sum, s) => sum + s.checks.length, 0);
    return { doneToday, bestCurrent, best, totalCheckins };
  }, [streaks, today]);

  // Re-read the week-start preference whenever the tab gains focus so a change
  // in Settings is reflected without restarting the app.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void (async () => {
        const settings = await readSettings();
        if (active) setWeekStartsMonday(settings.weekStartsMonday);
      })();
      return () => {
        active = false;
      };
    }, []),
  );

  useEffect(() => {
    let active = true;
    const loadFromStorage = async () => {
      let stored: Streak[] = [];
      try {
        stored = await loadStreaks({ throwOnError: true });
      } catch (error) {
        console.error("Failed to load streaks", error);
        return;
      }
      if (!active) return;
      setStreaks((prev) => {
        if (prev.length === 0) return stored;
        const ids = new Set(prev.map((s) => s.id));
        return [...prev, ...stored.filter((s) => !ids.has(s.id))];
      });
      setLoaded(true);
    };
    void loadFromStorage();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    void saveStreaks(streaks);
  }, [streaks, loaded]);

  // Reload when Settings clears or imports data so stale streaks can't resurrect.
  useEffect(
    () =>
      subscribeStorageChanges(() => {
        void (async () => {
          try {
            setStreaks(await loadStreaks({ throwOnError: true }));
          } catch (error) {
            console.error("Failed to reload streaks", error);
          }
        })();
      }),
    [],
  );

  const openAddModal = () => {
    setEditingId(null);
    setInputText("");
    setSelectedIcon(DEFAULT_STREAK_ICON);
    setModalVisible(true);
  };

  const openEditModal = (streak: Streak) => {
    setMenuStreakId(null);
    setEditingId(streak.id);
    setInputText(streak.name);
    setSelectedIcon(streak.icon);
    setModalVisible(true);
  };

  const onSave = () => {
    if (!inputText.trim()) return;
    if (editingId === null) {
      const newStreak: Streak = {
        id: Date.now().toString(),
        name: inputText.trim(),
        icon: selectedIcon,
        checks: [],
      };
      setStreaks((prev) => [newStreak, ...prev]);
    } else {
      setStreaks((prev) =>
        prev.map((s) =>
          s.id === editingId
            ? { ...s, name: inputText.trim(), icon: selectedIcon }
            : s,
        ),
      );
    }
    setModalVisible(false);
  };

  const removeStreak = (id: string) => {
    setStreaks((prev) => prev.filter((s) => s.id !== id));
  };

  const deleteStreak = async (id: string) => {
    setMenuStreakId(null);
    const { confirmDelete } = await readSettings();
    if (!confirmDelete) {
      removeStreak(id);
      return;
    }
    Alert.alert("Delete streak?", "Its check-in history will be removed too.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => removeStreak(id),
      },
    ]);
  };

  /**
   * Restart a streak: history cleared, count back to zero, but the streak
   * (name + icon) stays. Always confirmed — this is as destructive as delete.
   */
  const restartStreak = (id: string) => {
    const target = streaks.find((s) => s.id === id);
    setMenuStreakId(null);
    Alert.alert(
      "Restart streak?",
      target
        ? `"${target.name}" will go back to 0 days and its check-in history will be cleared. The streak itself stays.`
        : "This streak will go back to 0 days.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Restart",
          style: "destructive",
          onPress: () => {
            void tapFeedback("medium");
            setStreaks((prev) =>
              prev.map((s) => (s.id === id ? { ...s, checks: [] } : s)),
            );
          },
        },
      ],
    );
  };

  const toggleCheck = (id: string) => {
    const target = streaks.find((s) => s.id === id);
    const willCheck = target ? !target.checks.includes(today) : false;
    if (willCheck) void successFeedback();
    else void tapFeedback("light");
    setStreaks((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const has = s.checks.includes(today);
        return {
          ...s,
          checks: has ? s.checks.filter((c) => c !== today) : [...s.checks, today],
        };
      }),
    );
  };

  const menuStreak = streaks.find((s) => s.id === menuStreakId) ?? null;
  const previewSpec = streakIconFor(selectedIcon);

  const renderStreak = ({ item }: { item: Streak; index: number }) => {
    const checkedToday = item.checks.includes(today);
    const itemColor = colorForId(item.id, colors.palette);
    const spec = streakIconFor(item.icon);
    const streakNow = currentStreak(item.checks);
    const bestEver = longestStreak(item.checks);
    const tier = streakTier(streakNow);
    const doneThisWeek = weekDays.filter((d) =>
      item.checks.includes(dayKey(d)),
    ).length;

    return (
      <View style={styles.streakCard}>
        <View style={styles.streakCardHeader}>
          <View
            style={[styles.streakBadge, { backgroundColor: itemColor }]}
            accessibilityLabel={`${item.name}, ${spec.label}, ${streakNow} day streak`}
          >
            <Ionicons name={spec.icon} size={22} color={colors.onAccent} />
          </View>
          <View style={styles.streakTitleBlock}>
            <Text style={styles.streakTitle} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.streakSubtitle} numberOfLines={1}>
              {streakNow > 0
                ? `${streakNow} day${streakNow === 1 ? "" : "s"} current · Best ${bestEver} · ${item.checks.length} check-in${item.checks.length === 1 ? "" : "s"}`
                : bestEver > 0
                  ? `Best ${bestEver} day${bestEver === 1 ? "" : "s"} · ${item.checks.length} check-in${item.checks.length === 1 ? "" : "s"}`
                  : "No check-ins yet"}
            </Text>
            {streakNow > 0 ? (
              <View style={styles.streakTierPill}>
                <Ionicons name="ribbon-outline" size={12} color={itemColor} />
                <Text style={styles.streakTierText}>
                  {tier.label}
                  {tier.daysToNext !== null
                    ? ` · ${tier.daysToNext}d to next tier`
                    : " · top tier"}
                </Text>
              </View>
            ) : null}
          </View>
          <Pressable
            onPress={() => {
              void tapFeedback("medium");
              setMenuStreakId(item.id);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Options for ${item.name}`}
          >
            <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
          </Pressable>
        </View>

        <View
          style={styles.streakWeekBar}
          accessibilityLabel={`${doneThisWeek} of 7 days this week`}
        >
          <View
            style={[
              styles.streakWeekBarFill,
              { width: `${(doneThisWeek / 7) * 100}%`, backgroundColor: itemColor },
            ]}
          />
        </View>

        <View style={styles.streakWeek}>
          {weekDays.map((day, i) => {
            const key = dayKey(day);
            const done = item.checks.includes(key);
            const isFuture = day.getTime() > Date.now();
            const isToday = key === today;
            return (
              <Pressable
                key={i}
                style={[styles.streakDay, isToday && styles.streakDayToday]}
                onPress={() => setSelectedDay(key)}
                disabled={isFuture}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityState={{ disabled: isFuture }}
                accessibilityLabel={`${weekLabels[i]} ${day.toLocaleDateString()}`}
              >
                <Text
                  style={[
                    styles.streakDayLabel,
                    isToday && styles.streakDayTodayLabel,
                  ]}
                >
                  {weekLabels[i]}
                </Text>
                <Ionicons
                  name={done ? "ellipse" : "ellipse-outline"}
                  size={18}
                  color={
                    done ? itemColor : isFuture ? colors.surfaceAlt : colors.muted
                  }
                />
                <Text style={styles.streakDayNumber}>{day.getDate()}</Text>
              </Pressable>
            );
          })}
        </View>

        <TouchableOpacity
          style={[
            styles.streakCheckin,
            checkedToday && styles.streakCheckinActive,
            checkedToday && { backgroundColor: itemColor, borderColor: itemColor },
          ]}
          onPress={() => toggleCheck(item.id)}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityState={{ selected: checkedToday }}
          accessibilityLabel={
            checkedToday
              ? `${item.name} checked in today`
              : `Check in ${item.name} today`
          }
        >
          <Ionicons
            name={checkedToday ? spec.icon : spec.outline}
            size={sizes.icon}
            color={checkedToday ? colors.onAccent : itemColor}
          />
          <Text
            style={[
              styles.streakCheckinText,
              checkedToday && styles.streakCheckinTextActive,
            ]}
          >
            {checkedToday ? "Checked in today" : "Check in today"}
          </Text>
        </TouchableOpacity>
      </View>
    );
  };

  const bestSpec = summary.best
    ? streakIconFor(summary.best.icon)
    : streakIconFor(DEFAULT_STREAK_ICON);

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerSide} />
        <Text style={styles.headerTitle}>Streaks</Text>
        <View style={styles.headerSide}>
          <Pressable
            onPress={openAddModal}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Add streak"
          >
            <Ionicons name="add" size={28} color={colors.accent} />
          </Pressable>
        </View>
      </View>

      {streaks.length === 0 ? (
        <View style={styles.centered}>
          <Ionicons name="flame-outline" size={56} color={colors.muted} />
          <Text style={[styles.stubText, { marginTop: 14 }]}>
            No streaks yet — pick something to keep up, every day.
          </Text>
          <Pressable
            style={styles.streakEmptyButton}
            onPress={openAddModal}
            accessibilityRole="button"
            accessibilityLabel="Add your first streak"
          >
            <Ionicons name="add" size={18} color={colors.onAccent} />
            <Text style={styles.streakEmptyButtonText}>Add a streak</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={streaks}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.listContent, { paddingBottom: bottomPad }]}
          ListHeaderComponent={
            <View style={styles.streakHero}>
              <View style={styles.streakHeroTile}>
                <Ionicons name={bestSpec.icon} size={34} color={colors.onAccent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.streakHeroValue}>
                  {summary.bestCurrent}
                  <Text style={styles.streakHeroLabel}>
                    {" "}
                    day{summary.bestCurrent === 1 ? "" : "s"}
                  </Text>
                </Text>
                <Text style={styles.streakHeroLabel} numberOfLines={1}>
                  {summary.best
                    ? `${summary.best.name} is your longest current streak`
                    : "Check in today to start a streak"}
                </Text>
              </View>
              <View style={styles.streakHeroStats}>
                <Text style={styles.streakHeroStatValue}>
                  {summary.doneToday}/{streaks.length}
                </Text>
                <Text style={styles.streakHeroStatLabel}>done today</Text>
                <Text style={[styles.streakHeroStatValue, { marginTop: 6 }]}>
                  {summary.totalCheckins}
                </Text>
                <Text style={styles.streakHeroStatLabel}>check-ins</Text>
              </View>
            </View>
          }
          renderItem={renderStreak}
        />
      )}

      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModalVisible(false)}
          />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {editingId === null ? "Add Streak" : "Edit Streak"}
            </Text>
            <TextInput
              style={styles.modalInput}
              placeholder="What are you keeping up?"
              placeholderTextColor={colors.muted}
              value={inputText}
              onChangeText={setInputText}
              autoFocus
            />
            <Text style={styles.streakIconPickerLabel}>
              Icon · {previewSpec.label}
            </Text>
            <View
              style={styles.streakIconPicker}
              accessibilityRole="radiogroup"
              accessibilityLabel="Streak icon"
            >
              {STREAK_ICONS.map((def) => {
                const selected = def.key === selectedIcon;
                return (
                  <Pressable
                    key={def.key}
                    style={[
                      styles.streakIconOption,
                      selected && styles.streakIconOptionActive,
                    ]}
                    onPress={() => {
                      void tapFeedback("light");
                      setSelectedIcon(def.key);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${def.label} icon`}
                  >
                    <Ionicons
                      name={selected ? def.icon : def.outline}
                      size={22}
                      color={selected ? colors.onAccent : colors.muted}
                    />
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.modalActions}>
              <Pressable
                style={styles.modalButton}
                onPress={() => setModalVisible(false)}
              >
                <Text style={[styles.modalButtonText, styles.cancelButtonText]}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                style={[styles.modalButton, styles.saveButton]}
                onPress={onSave}
              >
                <Text style={[styles.modalButtonText, styles.saveButtonText]}>
                  Save
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={selectedDay !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedDay(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSelectedDay(null)}
          />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {(() => {
                if (!selectedDay) return "Check-ins";
                const [y, m, d] = selectedDay.split("-").map(Number);
                return new Date(y, m - 1, d).toLocaleDateString([], {
                  weekday: "long",
                  month: "short",
                  day: "numeric",
                });
              })()}
            </Text>
            {streaks.map((s) => {
              const done = selectedDay ? s.checks.includes(selectedDay) : false;
              const spec = streakIconFor(s.icon);
              const tileColor = colorForId(s.id, colors.palette);
              return (
                <View key={s.id} style={styles.streakDayRow}>
                  <View
                    style={[
                      styles.streakDayRowTile,
                      { backgroundColor: tileColor },
                    ]}
                  >
                    <Ionicons name={spec.icon} size={18} color={colors.onAccent} />
                  </View>
                  <Text style={styles.streakDayRowName} numberOfLines={1}>
                    {s.name}
                  </Text>
                  <Ionicons
                    name={done ? "checkmark-circle" : "ellipse-outline"}
                    size={20}
                    color={done ? tileColor : colors.muted}
                  />
                </View>
              );
            })}
            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalButton, styles.saveButton]}
                onPress={() => setSelectedDay(null)}
              >
                <Text style={[styles.modalButtonText, styles.saveButtonText]}>
                  Close
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={menuStreak !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuStreakId(null)}
      >
        <View style={styles.noteMenuOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setMenuStreakId(null)}
            accessibilityRole="button"
            accessibilityLabel="Close streak menu"
          />
          {menuStreak ? (
            <View
              style={[
                styles.noteMenuSheet,
                { paddingBottom: insets.bottom + 16 },
              ]}
            >
              <View style={styles.noteMenuHandle} />

              <View style={styles.noteMenuPreview}>
                <View
                  style={[
                    styles.streakDayRowTile,
                    {
                      backgroundColor: colorForId(
                        menuStreak.id,
                        colors.palette,
                      ),
                    },
                  ]}
                >
                  <Ionicons
                    name={streakIconFor(menuStreak.icon).icon}
                    size={18}
                    color={colors.onAccent}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.noteMenuTitle} numberOfLines={1}>
                    {menuStreak.name}
                  </Text>
                  <Text style={styles.noteMenuPreviewText} numberOfLines={1}>
                    {currentStreak(menuStreak.checks)} day
                    {currentStreak(menuStreak.checks) === 1 ? "" : "s"} current ·{" "}
                    {menuStreak.checks.length} check-in
                    {menuStreak.checks.length === 1 ? "" : "s"}
                  </Text>
                </View>
              </View>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuAction,
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
                onPress={() => openEditModal(menuStreak)}
                accessibilityRole="button"
                accessibilityLabel="Edit streak"
              >
                <Ionicons name="create-outline" size={22} color={colors.accent} />
                <Text style={styles.noteMenuActionText}>Edit streak</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuAction,
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
                onPress={() => restartStreak(menuStreak.id)}
                accessibilityRole="button"
                accessibilityLabel="Restart streak"
              >
                <Ionicons name="refresh-outline" size={22} color={colors.danger} />
                <Text
                  style={[styles.noteMenuActionText, { color: colors.danger }]}
                >
                  Restart streak
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuAction,
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
                onPress={() => void deleteStreak(menuStreak.id)}
                accessibilityRole="button"
                accessibilityLabel="Delete streak"
              >
                <Ionicons
                  name="trash-outline"
                  size={22}
                  color={colors.danger}
                />
                <Text
                  style={[styles.noteMenuActionText, { color: colors.danger }]}
                >
                  Delete streak
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.noteMenuCancel,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => setMenuStreakId(null)}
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
