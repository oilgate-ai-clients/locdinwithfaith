import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { colorScheme, useColorScheme } from "nativewind";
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
export type ThemeColors = (typeof palette)[ColorScheme];

// NativeWind's store is what `dark:` utilities read, so hook colors and utilities cannot disagree.
export function useAppColorScheme(): ColorScheme {
  return useColorScheme().colorScheme === "dark" ? "dark" : "light";
}

export function useThemeColors(): ThemeColors {
  return palette[useAppColorScheme()];
}

/**
 * A color with a light and a dark value, for style props on every platform (`DynamicColorIOS` throws on Android).
 *
 * iOS swaps it natively when the appearance changes. Android and web return the value for the scheme at the time
 * of the call, so call it while rendering a component that re-renders on a scheme change (one using `useThemeColors`).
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
