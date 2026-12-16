import type { ComponentProps } from "react";
import type { Ionicons } from "@expo/vector-icons";

export type IoniconName = ComponentProps<typeof Ionicons>["name"];

/** Selectable icons a streak can wear. Keys are persisted, names are not. */
export type StreakIconKey =
  | "flame"
  | "leaf"
  | "flash"
  | "heart"
  | "star"
  | "trophy"
  | "barbell"
  | "book"
  | "water"
  | "moon"
  | "sunny"
  | "shield"
  | "sparkles"
  | "rose"
  | "cafe"
  | "footsteps"
  | "flower"
  | "paw";

export type StreakIconDef = {
  key: StreakIconKey;
  label: string;
  icon: IoniconName;
  outline: IoniconName;
};

export const STREAK_ICONS: StreakIconDef[] = [
  { key: "flame", label: "Flame", icon: "flame", outline: "flame-outline" },
  { key: "leaf", label: "Leaf", icon: "leaf", outline: "leaf-outline" },
  { key: "flash", label: "Bolt", icon: "flash", outline: "flash-outline" },
  { key: "heart", label: "Heart", icon: "heart", outline: "heart-outline" },
  { key: "star", label: "Star", icon: "star", outline: "star-outline" },
  { key: "trophy", label: "Trophy", icon: "trophy", outline: "trophy-outline" },
  { key: "barbell", label: "Workout", icon: "barbell", outline: "barbell-outline" },
  { key: "book", label: "Reading", icon: "book", outline: "book-outline" },
  { key: "water", label: "Water", icon: "water", outline: "water-outline" },
  { key: "moon", label: "Moon", icon: "moon", outline: "moon-outline" },
  { key: "sunny", label: "Sunny", icon: "sunny", outline: "sunny-outline" },
  { key: "shield", label: "Shield", icon: "shield", outline: "shield-outline" },
  { key: "sparkles", label: "Sparkles", icon: "sparkles", outline: "sparkles-outline" },
  { key: "rose", label: "Rose", icon: "rose", outline: "rose-outline" },
  { key: "cafe", label: "Cafe", icon: "cafe", outline: "cafe-outline" },
  { key: "footsteps", label: "Steps", icon: "footsteps", outline: "footsteps-outline" },
  { key: "flower", label: "Flower", icon: "flower", outline: "flower-outline" },
  { key: "paw", label: "Paw", icon: "paw", outline: "paw-outline" },
];

export const DEFAULT_STREAK_ICON: StreakIconKey = "flame";

export function isStreakIconKey(value: unknown): value is StreakIconKey {
  return (
    typeof value === "string" &&
    STREAK_ICONS.some((def) => def.key === value)
  );
}

export function streakIconFor(key: string | null | undefined): StreakIconDef {
  return (
    STREAK_ICONS.find((def) => def.key === key) ??
    STREAK_ICONS.find((def) => def.key === DEFAULT_STREAK_ICON) ??
    STREAK_ICONS[0]
  );
}
