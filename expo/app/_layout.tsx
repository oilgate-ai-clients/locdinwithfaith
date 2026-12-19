import { GestureHandlerRootView } from "react-native-gesture-handler";
import "../global.css";
import Constants from "expo-constants";
import { useFonts } from "expo-font";
import { Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { colorScheme } from "nativewind";
import { useLayoutEffect } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { platformStackOptions } from "../components/native/stackOptions";
import { OSBridge } from "../components/os/OSBridge";
import { ExpandHost } from "../components/ui/ExpandCard";
import { AuthProvider } from "../lib/auth";
import { ReduceMotionSync, useEntranceReady } from "../lib/motion";
import { StudioProvider } from "../lib/studio-context";
import { navigationThemes, useAppColorScheme, useThemeColors } from "../lib/theme";
import { ToastHost } from "../components/ui/Toast";

declare const document: {
  documentElement: { classList: { toggle(token: string, force?: boolean): void } };
};

const userInterfaceStyle = Constants.expoConfig?.userInterfaceStyle ?? "light";

export default function RootLayout() {
  const scheme = useAppColorScheme();
  const entranceReady = useEntranceReady();
  const colors = useThemeColors();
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

  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    colorScheme.set(userInterfaceStyle === "automatic" ? "system" : userInterfaceStyle);
  }, []);

  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    document.documentElement.classList.toggle("dark", scheme === "dark");
  }, [scheme]);

  if (!entranceReady || !fontsReady) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider value={navigationThemes[scheme]}>
          <ReduceMotionSync />
          <OSBridge />
          <StatusBar style="auto" />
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
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
