import AsyncStorage from "@react-native-async-storage/async-storage";
import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { colorScheme, useColorScheme } from "nativewind";
import { createContext, createElement, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type ColorValue, DynamicColorIOS, Platform, StyleSheet } from "react-native";

export { innerRadius, radius } from "./radius";

// Spacing steps in pt; the same names as the Tailwind spacing tokens.
export const space = { inline: 4, stack: 8, item: 12, inset: 16, margin: 20, group: 32, pause: 48, hero: 96 } as const;

// One device pixel: the width of every separator line (`border-hairline`, `h-hairline` in classes).
export const hairline = StyleSheet.hairlineWidth;

// Hex mirror of the RGB channels in global.css — change a token in both places.
export const palette = {
  light: {
    background: "#FDF6F9",
    foreground: "#000000",
    card: "#FFFFFF",
    cardForeground: "#000000",
    primary: "#9E1457",
    primaryForeground: "#FFFFFF",
    secondary: "#FFE3EE",
    secondaryForeground: "#000000",
    muted: "#FFE3EE",
    mutedForeground: "#5C4953",
    destructive: "#9E1457",
    destructiveForeground: "#FFFFFF",
    border: "#FFE3EE",
    input: "#FFFFFF",
  },
  dark: {
    background: "#000000",
    foreground: "#FFFFFF",
    card: "#1D151B",
    cardForeground: "#FFFFFF",
    primary: "#FF6BB5",
    primaryForeground: "#000000",
    secondary: "#1D151B",
    secondaryForeground: "#FFFFFF",
    muted: "#1D151B",
    mutedForeground: "#FFE3EE",
    destructive: "#FF6BB5",
    destructiveForeground: "#000000",
    border: "#1D151B",
    input: "#1D151B",
  },
} as const;

// The app's idea: Faith's signature on Night, her photographs doing the talking, pink only on what you press.
// The always-dark surfaces (the opening photograph, the photo viewer) use Night whatever the appearance.
export const night = { solid: "#000000", clear: "rgba(0,0,0,0)", veil: "rgba(0,0,0,0.55)", ink: "#FFFFFF", pink: "#FF6BB5" } as const;

export type ColorScheme = keyof typeof palette;
export type ThemeMode = "system" | "light" | "dark";
export type ThemeColors = (typeof palette)[ColorScheme];

const THEME_STORAGE_KEY = "faith_theme_mode";

declare const document: { documentElement: { classList: { toggle(token: string, force?: boolean): void } } } | undefined;
declare const window:
  | {
      matchMedia?: (query: string) => {
        matches: boolean;
        addEventListener?: (event: string, listener: () => void) => void;
        removeEventListener?: (event: string, listener: () => void) => void;
      };
    }
  | undefined;

interface ThemePreferenceValue {
  mode: ThemeMode;
  setMode: (next: ThemeMode) => void;
}

const ThemePreferenceContext = createContext<ThemePreferenceValue>({
  mode: "system",
  setMode: () => undefined,
});

function applyColorScheme(mode: ThemeMode) {
  colorScheme.set(mode);
  if (Platform.OS === "web" && typeof document !== "undefined" && document) {
    const prefersDark = typeof window !== "undefined" && window?.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)").matches : false;
    const resolvedDark = mode === "dark" || (mode === "system" && prefersDark);
    document.documentElement.classList.toggle("dark", resolvedDark);
  }
}

export function ThemePreferenceProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>("system");

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (!live) return;
        const valid: ThemeMode = saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
        setModeState(valid);
        applyColorScheme(valid);
      })
      .catch(() => {
        applyColorScheme("system");
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web" || mode !== "system" || typeof window === "undefined" || !window?.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyColorScheme("system");
    if (mq.addEventListener) {
      mq.addEventListener("change", listener);
      return () => mq.removeEventListener?.("change", listener);
    }
    return undefined;
  }, [mode]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    applyColorScheme(next);
    AsyncStorage.setItem(THEME_STORAGE_KEY, next).catch(() => undefined);
  }, []);

  const value = useMemo(() => ({ mode, setMode }), [mode, setMode]);
  return createElement(ThemePreferenceContext.Provider, { value }, children);
}

export function useThemePreference(): ThemePreferenceValue {
  return useContext(ThemePreferenceContext);
}

// NativeWind's store is what `dark:` utilities read, so hook colors and utilities cannot disagree.
export function useAppColorScheme(): ColorScheme {
  return useColorScheme().colorScheme === "dark" ? "dark" : "light";
}

export function useThemeColors(): ThemeColors {
  return palette[useAppColorScheme()];
}

/**
 * A color with a light and a dark value, for style props on every platform (`DynamicColorIOS` throws on Android).
 */
export function dynamicColor(light: string, dark: string): ColorValue {
  if (Platform.OS === "ios") return DynamicColorIOS({ light, dark });
  return colorScheme.get() === "dark" ? dark : light;
}

function navigationTheme(scheme: ColorScheme, base: Theme): Theme {
  const colors = palette[scheme];
  return {
    ...base,
    colors: {
      primary: colors.primary,
      background: colors.background,
      card: colors.card,
      text: colors.foreground,
      border: colors.border,
      notification: colors.destructive,
    },
  };
}

export const navigationThemes: Record<ColorScheme, Theme> = {
  light: navigationTheme("light", DefaultTheme),
  dark: navigationTheme("dark", DarkTheme),
};
