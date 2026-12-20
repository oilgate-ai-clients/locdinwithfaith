import { GestureHandlerRootView } from "react-native-gesture-handler";
import "../global.css";
import { useFonts } from "expo-font";
import { Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useLayoutEffect } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { platformStackOptions } from "../components/native/stackOptions";
import { OSBridge } from "../components/os/OSBridge";
import { ExpandHost } from "../components/ui/ExpandCard";
import { ToastHost } from "../components/ui/Toast";
import { AuthProvider } from "../lib/auth";
import { ReduceMotionSync, useEntranceReady } from "../lib/motion";
import { StudioProvider } from "../lib/studio-context";
import { navigationThemes, ThemePreferenceProvider, useAppColorScheme, useThemeColors } from "../lib/theme";

declare const document: {
  documentElement: { classList: { toggle(token: string, force?: boolean): void } };
};

function RootShell() {
  const scheme = useAppColorScheme();
  const colors = useThemeColors();

  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    document.documentElement.classList.toggle("dark", scheme === "dark");
  }, [scheme]);

  return (
    <ThemeProvider value={navigationThemes[scheme]}>
      <ReduceMotionSync />
      <OSBridge />
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <AuthProvider>
        <StudioProvider>
          <ExpandHost>
            <Stack
              screenOptions={{
                headerShown: false,
                headerShadowVisible: false,
                headerTintColor: colors.primary,
                headerTitleStyle: { color: colors.foreground, fontFamily: "DMSans-SemiBold" },
                headerBackButtonDisplayMode: "minimal",
                headerStyle: Platform.OS === "web" ? { backgroundColor: colors.background } : undefined,
                contentStyle: { backgroundColor: colors.background },
                ...platformStackOptions,
              }}
            >
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="about" />
              <Stack.Screen name="policies" />
              <Stack.Screen name="book" />
              <Stack.Screen name="sign-in" />
              <Stack.Screen name="account" />
              <Stack.Screen name="admin" />
            </Stack>
          </ExpandHost>
        </StudioProvider>
      </AuthProvider>
      <ToastHost />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const entranceReady = useEntranceReady();
  const [fontsReady] = useFonts({
    "Cormorant-Medium": require("../assets/fonts/Cormorant-Medium.ttf"),
    "Cormorant-SemiBold": require("../assets/fonts/Cormorant-SemiBold.ttf"),
    "Cormorant-MediumItalic": require("../assets/fonts/Cormorant-MediumItalic.ttf"),
    "Cormorant-SemiBoldItalic": require("../assets/fonts/Cormorant-SemiBoldItalic.ttf"),
    "DMSans-Regular": require("../assets/fonts/DMSans-Regular.ttf"),
    "DMSans-Medium": require("../assets/fonts/DMSans-Medium.ttf"),
    "DMSans-SemiBold": require("../assets/fonts/DMSans-SemiBold.ttf"),
    "DMSans-Bold": require("../assets/fonts/DMSans-Bold.ttf"),
  });

  if (!entranceReady || !fontsReady) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemePreferenceProvider>
          <RootShell />
        </ThemePreferenceProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
