import { Ionicons } from "@expo/vector-icons";
import {
  STREAK_ICONS,
  isStreakIconKey,
  streakIconFor,
} from "../streakIcons";
import { streakTier } from "../streaks";

describe("STREAK_ICONS", () => {
  it("every icon name exists in the Ionicons glyph map", () => {
    const glyphMap = Ionicons.glyphMap as Record<string, number>;
    for (const def of STREAK_ICONS) {
      expect(glyphMap[def.icon]).toBeDefined();
      expect(glyphMap[def.outline]).toBeDefined();
    }
  });

  it("includes a leaf icon and unique keys", () => {
    const keys = STREAK_ICONS.map((d) => d.key);
    expect(keys).toContain("leaf");
    expect(new Set(keys).size).toBe(keys.length);
    expect(isStreakIconKey("leaf")).toBe(true);
    expect(isStreakIconKey("nope")).toBe(false);
    expect(streakIconFor("water").key).toBe("water");
    expect(streakIconFor(undefined).key).toBe("flame");
    expect(streakIconFor("bogus").key).toBe("flame");
  });
});

describe("streakTier", () => {
  it("reports not-started at zero", () => {
    expect(streakTier(0).label).toBe("Not started");
    expect(streakTier(0).daysToNext).toBe(1);
  });

  it("climbs tiers and counts down to the next", () => {
    expect(streakTier(1).label).toBe("Getting started");
    expect(streakTier(3).daysToNext).toBe(4);
    expect(streakTier(7).label).toBe("One week strong");
    expect(streakTier(29).daysToNext).toBe(1);
    expect(streakTier(30).label).toBe("Monthly habit");
  });

  it("tops out at the highest tier", () => {
    const top = streakTier(400);
    expect(top.label).toBe("Year of discipline");
    expect(top.nextAt).toBeNull();
    expect(top.daysToNext).toBeNull();
  });
});
