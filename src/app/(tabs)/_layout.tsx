import { Ionicons } from "@expo/vector-icons";
import { BlurView, type BlurTint } from "expo-blur";
import { GlassView, isGlassEffectAPIAvailable } from "expo-glass-effect";
import { Tabs } from "expo-router";
import { SymbolView, type SFSymbol } from "expo-symbols";
import { useMemo, type ComponentProps } from "react";
import {
  Platform,
  StyleSheet,
  type ColorValue,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fonts, sizes } from "../../styles/styles";
import { useAppTheme } from "../../theme";

type IoniconName = ComponentProps<typeof Ionicons>["name"];

type TabIconSpec = {
  symbol: SFSymbol;
  symbolActive: SFSymbol;
  focused: IoniconName;
  unfocused: IoniconName;
};

const makeIcon = (spec: TabIconSpec) => {
  const { symbol, symbolActive, focused, unfocused } = spec;
  const TabIcon = ({
    focused: isFocused,
    color,
  }: {
    focused: boolean;
    color: ColorValue;
  }) => (
    <SymbolView
      name={isFocused ? symbolActive : symbol}
      tintColor={color}
      size={sizes.tabIcon + 3}
      weight={isFocused ? "semibold" : "regular"}
      fallback={
        <Ionicons
          size={sizes.tabIcon}
          name={isFocused ? focused : unfocused}
          color={color}
        />
      }
    />
  );
  TabIcon.displayName = `TabIcon(${symbol})`;
  return TabIcon;
};

// Created once at module level: calling makeIcon() inside render minted new
// component types on every render (including theme switches), remounting
// every tab icon and causing flicker.
const ICONS = {
  todos: makeIcon({
    symbol: "checkmark.circle",
    symbolActive: "checkmark.circle.fill",
    focused: "checkmark-circle",
    unfocused: "checkmark-circle-outline",
  }),
  notes: makeIcon({
    symbol: "doc.text",
    symbolActive: "doc.text.fill",
    focused: "document",
    unfocused: "document-outline",
  }),
  streaks: makeIcon({
    symbol: "flame",
    symbolActive: "flame.fill",
    focused: "flame",
    unfocused: "flame-outline",
  }),
  stats: makeIcon({
    symbol: "chart.bar",
    symbolActive: "chart.bar.fill",
    focused: "podium",
    unfocused: "podium-outline",
  }),
  settings: makeIcon({
    symbol: "gearshape",
    symbolActive: "gearshape.fill",
    focused: "settings",
    unfocused: "settings-outline",
  }),
};

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const { mode, colors, style: themeStyle } = useAppTheme();
  const material = themeStyle === "material";

  const useGlass = Platform.OS === "ios" && isGlassEffectAPIAvailable();

  const floatingBarStyle = useMemo<ViewStyle>(
    () => ({
      position: "absolute",
      left: 12,
      right: 12,
      bottom: insets.bottom + 10,
      height: sizes.tabBarHeight,
      borderRadius: sizes.tabBarHeight / 2,
      borderTopWidth: 0,
      borderWidth: StyleSheet.hairlineWidth,
      // Material gets a solid tonal surface; Classic keeps the frosted pill.
      borderColor: material
        ? colors.border
        : mode === "dark"
          ? "rgba(255,255,255,0.18)"
          : "rgba(0,0,0,0.12)",
      backgroundColor: material ? colors.surface : "transparent",
      overflow: "hidden",
      elevation: material ? 6 : 0,
      shadowColor: "#000",
      shadowOpacity: material ? 0.25 : 0.3,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
    }),
    [insets.bottom, mode, material, colors.border, colors.surface],
  );

  const glassTint = useMemo<BlurTint>(
    () => (mode === "dark" ? "dark" : "light"),
    [mode],
  );

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarBackground: () =>
          material && Platform.OS !== "ios" ? null : useGlass ? (
            <GlassView
              style={StyleSheet.absoluteFill}
              glassEffectStyle="regular"
              colorScheme={mode}
            />
          ) : (
            <BlurView
              tint={glassTint}
              intensity={80}
              experimentalBlurMethod="dimezisBlurView"
              style={StyleSheet.absoluteFill}
            />
          ),
        tabBarStyle: floatingBarStyle,
        tabBarLabelStyle: {
          fontFamily: fonts.semibold,
          fontSize: 10,
          fontWeight: "600",
          letterSpacing: 0.2,
        },
        tabBarItemStyle: {
          justifyContent: "center",
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Todos",
          tabBarIcon: ICONS.todos,
        }}
      />
      <Tabs.Screen
        name="notes"
        options={{
          title: "Notes",
          tabBarIcon: ICONS.notes,
        }}
      />
      <Tabs.Screen
        name="streaks"
        options={{
          title: "Streaks",
          tabBarIcon: ICONS.streaks,
        }}
      />
      <Tabs.Screen
        name="statistics"
        options={{
          title: "Stats",
          tabBarIcon: ICONS.stats,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "Settings",
          tabBarIcon: ICONS.settings,
        }}
      />
    </Tabs>
  );
}
