import { LinearGradient } from "expo-linear-gradient";
import { Redirect, router, Stack, usePathname } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { Loading } from "@/components/admin";
import { PillButton } from "@/components/brand";
import { TopBar } from "@/components/top-bar";
import { Text } from "@/components/ui/Text";
import { AdminProvider } from "@/lib/admin-context";
import { useAuth } from "@/lib/auth";
import { readable, useWideStyle } from "@/lib/layout";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

const AREAS = [
  { label: "Overview", path: "/admin" },
  { label: "Calendar", path: "/admin/calendar" },
  { label: "Clients", path: "/admin/clients" },
  { label: "Services", path: "/admin/services" },
  { label: "Photos", path: "/admin/photos" },
  { label: "Reviews", path: "/admin/reviews" },
  { label: "Analytics", path: "/admin/analytics" },
  { label: "Settings", path: "/admin/settings" },
] as const;

function areaOf(pathname: string): string {
  if (pathname.startsWith("/admin/booking")) return "/admin/calendar";
  if (pathname.startsWith("/admin/client")) return "/admin/clients";
  return AREAS.find((a) => a.path === pathname)?.path ?? "/admin";
}

/** The eight studio areas on one line that scrolls sideways; the open one is pink and underlined. */
function AreaTabs() {
  const current = areaOf(usePathname());
  const colors = useThemeColors();
  const wide = useWideStyle();
  return (
    <View className="bg-background">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={[wide, { paddingHorizontal: 12 }]}>
        {AREAS.map((a) => {
          const on = a.path === current;
          return (
            <Pressable key={a.path} accessibilityRole="tab" aria-selected={on} onPress={() => router.replace(a.path)} className="min-h-[44px] items-center justify-center px-stack active:opacity-60">
              <Text className={cn("text-[15px] leading-[20px]", on ? "font-body-semibold text-primary" : "font-body-medium text-muted-foreground")}>{a.label}</Text>
              <View className={cn("h-[2px] w-full rounded-full", on ? "bg-primary" : "bg-transparent")} />
            </Pressable>
          );
        })}
      </ScrollView>
      <LinearGradient pointerEvents="none" colors={[`${colors.background}00`, colors.background]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 28 }} />
    </View>
  );
}

export default function AdminLayout() {
  const auth = useAuth();
  const colors = useThemeColors();
  if (!auth.loading && !auth.session) return <Redirect href="/sign-in" />;
  return (
    <View className="flex-1 bg-background">
      <TopBar back />
      {auth.loading ? (
        <View style={readable} className="p-margin">
          <Loading />
        </View>
      ) : !auth.isAdmin ? (
        <View style={readable} className="gap-item p-margin">
          <Text accessibilityRole="header" className="font-display text-[28px] leading-[34px] text-foreground">
            Studio Admin
          </Text>
          <Text className="text-[15px] leading-[21px] text-foreground">{auth.email} is not on the studio's admin list, so the studio's records stay closed to it.</Text>
          <PillButton label="My Locs & Bookings" onPress={() => router.replace("/account")} />
        </View>
      ) : (
        <AdminProvider>
          <AreaTabs />
          <Stack screenOptions={{ headerShown: false, animation: "none", contentStyle: { backgroundColor: colors.background } }} />
        </AdminProvider>
      )}
    </View>
  );
}
