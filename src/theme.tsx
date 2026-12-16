import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useColorScheme } from "react-native";
import { STORAGE_KEYS } from "./lib/storage";
import {
  ACCENTS,
  buildAccentTheme,
  createStyles,
  type AccentKey,
  type AppStyles,
  type ThemeColors,
  type ThemeStyle,
} from "./styles/styles";

const THEME_KEY = STORAGE_KEYS.theme;
const ACCENT_KEY = STORAGE_KEYS.accent;
const STYLE_KEY = STORAGE_KEYS.themeStyle;

export type ThemeMode = "dark" | "light";

type ThemeValue = {
  mode: ThemeMode;
  accentKey: AccentKey;
  style: ThemeStyle;
  colors: ThemeColors;
  styles: AppStyles;
  /** False until the persisted theme has been read (splash stays up). */
  hydrated: boolean;
  setMode: (mode: ThemeMode) => void;
  setAccent: (key: AccentKey) => void;
  setStyle: (style: ThemeStyle) => void;
};

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [mode, setMode] = useState<ThemeMode>(
    systemScheme === "light" ? "light" : "dark",
  );
  const [accentKey, setAccentKey] = useState<AccentKey>("blue");
  const [style, setStyleState] = useState<ThemeStyle>("classic");
  const [hydrated, setHydrated] = useState(false);

  // If the user changes a value before the persisted read resolves, the
  // late read must not overwrite their choice (the old code raced here,
  // which made an immediate Classic<->Material switch appear to revert).
  const touchedRef = useRef({ mode: false, accent: false, style: false });

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.multiGet([THEME_KEY, ACCENT_KEY, STYLE_KEY])
      .then((pairs) => {
        if (cancelled) return;
        const stored = Object.fromEntries(pairs);
        const touched = touchedRef.current;
        if (
          !touched.mode &&
          (stored[THEME_KEY] === "light" || stored[THEME_KEY] === "dark")
        ) {
          setMode(stored[THEME_KEY]);
        }
        if (
          !touched.accent &&
          typeof stored[ACCENT_KEY] === "string" &&
          ACCENTS.some((a) => a.key === stored[ACCENT_KEY])
        ) {
          setAccentKey(stored[ACCENT_KEY] as AccentKey);
        }
        if (
          !touched.style &&
          (stored[STYLE_KEY] === "classic" ||
            stored[STYLE_KEY] === "material")
        ) {
          setStyleState(stored[STYLE_KEY]);
        }
      })
      .catch((error) => console.error("Failed to load theme", error))
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<ThemeValue>(() => {
    const apply = (next: ThemeMode) => {
      touchedRef.current.mode = true;
      setMode(next);
      AsyncStorage.setItem(THEME_KEY, next).catch((error) =>
        console.error("Failed to save theme", error),
      );
    };
    const applyAccent = (key: AccentKey) => {
      touchedRef.current.accent = true;
      setAccentKey(key);
      AsyncStorage.setItem(ACCENT_KEY, key).catch((error) =>
        console.error("Failed to save accent", error),
      );
    };
    const applyStyle = (next: ThemeStyle) => {
      touchedRef.current.style = true;
      setStyleState(next);
      AsyncStorage.setItem(STYLE_KEY, next).catch((error) =>
        console.error("Failed to save theme style", error),
      );
    };
    const colors: ThemeColors = buildAccentTheme(accentKey, mode, style);
    return {
      mode,
      accentKey,
      style,
      colors,
      styles: createStyles(colors, style),
      hydrated,
      setMode: apply,
      setAccent: applyAccent,
      setStyle: applyStyle,
    };
  }, [accentKey, mode, style, hydrated]);

  // Render nothing until the saved theme is known: the native splash is
  // still covering the screen, and painting the defaults first caused a
  // visible Classic flash (then a flip) for Material users on every launch.
  if (!hydrated) return null;

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useAppTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useAppTheme must be used within a ThemeProvider");
  }
  return ctx;
}
