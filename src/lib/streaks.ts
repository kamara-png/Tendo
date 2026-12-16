import { dayKey, shiftDays } from "./dates";

/** Milestone tiers a current streak grows through. */
const STREAK_TIERS: { label: string; minDays: number }[] = [
  { label: "Getting started", minDays: 1 },
  { label: "Warming up", minDays: 3 },
  { label: "One week strong", minDays: 7 },
  { label: "Two weeks in", minDays: 14 },
  { label: "Monthly habit", minDays: 30 },
  { label: "Sixty days", minDays: 60 },
  { label: "Century club", minDays: 100 },
  { label: "Half a year", minDays: 180 },
  { label: "Year of discipline", minDays: 365 },
];

export type StreakTier = {
  label: string;
  /** Days needed for the NEXT tier, or null at the top tier. */
  nextAt: number | null;
  /** Days left until the next tier, or null at the top tier. */
  daysToNext: number | null;
};

export function streakTier(days: number): StreakTier {
  let current = STREAK_TIERS[0];
  for (const tier of STREAK_TIERS) {
    if (days >= tier.minDays) current = tier;
  }
  const next = STREAK_TIERS.find((t) => t.minDays > days) ?? null;
  return {
    label: days <= 0 ? "Not started" : current.label,
    nextAt: next?.minDays ?? null,
    daysToNext: next ? next.minDays - days : null,
  };
}

/** Parse a `YYYY-MM-DD` check key to a local-midnight timestamp, or null. */
export const checkTime = (key: string): number | null => {
  const parts = key.split("-").map(Number);
  if (parts.length !== 3) return null;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
};

/**
 * Length of the run of consecutive checked days ending today (or yesterday, so
 * a streak isn't lost before the day is over).
 */
export const currentStreak = (checks: string[], from: Date = new Date()): number => {
  const set = new Set(checks);
  let cursor = new Date(from);
  if (!set.has(dayKey(cursor))) cursor = shiftDays(cursor, -1);
  let length = 0;
  while (set.has(dayKey(cursor))) {
    length += 1;
    cursor = shiftDays(cursor, -1);
  }
  return length;
};

/** Longest run of consecutive checked days, all-time. */
export const longestStreak = (checks: string[]): number => {
  const days = Array.from(new Set(checks))
    .map((key) => checkTime(key))
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const day of days) {
    run =
      prev !== null && Math.round((day - prev) / 86400000) === 1 ? run + 1 : 1;
    if (run > best) best = run;
    prev = day;
  }
  return best;
};
