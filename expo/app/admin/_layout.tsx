import { LinearGradient } from "expo-linear-gradient";
import { Redirect, router, Stack, usePathname } from "expo-router";
import { type ComponentRef, useCallback, useEffect, useRef, useState } from "react";
import { type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, Platform, Pressable, ScrollView, View } from "react-native";

import { Loading } from "@/components/admin";
import { PillButton } from "@/components/brand";
import { SymbolIcon } from "@/components/symbol-icon";
import { TopBar } from "@/components/top-bar";
import { Text } from "@/components/ui/Text";
import { AdminProvider } from "@/lib/admin-context";
import { useAuth } from "@/lib/auth";
import { readable, useWideStyle } from "@/lib/layout";
import { revealOffset } from "@/lib/reveal";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** Exact locked Admin horizontal tab order. Decisions lives ONLY in the Account dropdown. */
const AREAS = [
  { label: "Overview", path: "/admin" },
  { label: "Calendar", path: "/admin/calendar" },
  { label: "Clients", path: "/admin/clients" },
  { label: "Services", path: "/admin/services" },
  { label: "Communications", path: "/admin/communications" },
  { label: "Photos", path: "/admin/photos" },
  { label: "Reviews", path: "/admin/reviews" },
  { label: "Analytics", path: "/admin/analytics" },
  { label: "Settings", path: "/admin/settings" },
] as const;

function areaOf(pathname: string): string {
  if (pathname.startsWith("/admin/booking")) return "/admin/calendar";
  if (pathname.startsWith("/admin/client")) return "/admin/clients";
  if (pathname.startsWith("/admin/decisions")) return "";
  return AREAS.find((a) => a.path === pathname)?.path ?? "/admin";
}

const NO_FOCUS_BOX =
  Platform.OS === "web" ? ({ outlineStyle: "none", outlineWidth: 0 } as object) : undefined;

/** Studio admin navigation tabs with crisp left/right scroll chevrons and soft edge fades when overflowing. */
function AreaTabs() {
  const current = areaOf(usePathname());
  const colors = useThemeColors();
  const wide = useWideStyle();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [containerWidth, setContainerWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [scrollX, setScrollX] = useState(0);

  const overflows = contentWidth > containerWidth + 4 && containerWidth > 0;
  const canScrollLeft = overflows && scrollX > 4;
  const canScrollRight = overflows && contentWidth - containerWidth - scrollX > 4;

  const onContainerLayout = useCallback((e: LayoutChangeEvent) => {
    setContainerWidth(e.nativeEvent.layout.width);
  }, []);

  const onContentSizeChange = useCallback((w: number) => {
    setContentWidth(w);
  }, []);

  // Bring the active tab into view when a route is opened (e.g. Settings from the profile menu), once per route, with
  // the smallest horizontal scroll and no vertical movement or focus change. Manual scrolling afterwards is left alone.
  const tabLayouts = useRef<Record<string, { x: number; width: number }>>({});
  const [layoutTick, setLayoutTick] = useState(0);
  const revealedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (revealedFor.current === current) return;
    if (!tabLayouts.current[current] || !containerWidth) return;
    // On web the content container can report the viewport width while the tabs overflow it, so the real scrollable
    // width is taken from the tabs' own measured extents as well.
    const tabsEnd = Math.max(0, ...Object.values(tabLayouts.current).map((l) => l.x + l.width)) + 12;
    const next = revealOffset(tabLayouts.current[current], scrollX, containerWidth, Math.max(contentWidth, tabsEnd));
    revealedFor.current = current;
    if (next === undefined) return;
    scrollRef.current?.scrollTo({ x: next, animated: false });
    setScrollX(next);
  }, [current, containerWidth, contentWidth, layoutTick, scrollX]);

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    setScrollX(e.nativeEvent.contentOffset.x);
  }, []);

  const scrollBy = useCallback(
    (delta: number) => {
      const max = Math.max(0, contentWidth - containerWidth);
      const next = Math.max(0, Math.min(max, scrollX + delta));
      scrollRef.current?.scrollTo({ x: next, animated: true });
      setScrollX(next);
    },
    [contentWidth, containerWidth, scrollX],
  );

  return (
    <View
      onLayout={onContainerLayout}
      className="relative border-b-[0.5px] border-foreground/10 bg-background"
    >
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        scrollEventThrottle={16}
        onScroll={onScroll}
        onContentSizeChange={onContentSizeChange}
        contentContainerStyle={[wide, { paddingHorizontal: 12, gap: 2 }]}
      >
        {AREAS.map((a) => {
          const on = a.path === current;
          return (
            <Pressable
              key={a.path}
              accessibilityRole="tab"
              aria-selected={on}
              onLayout={(e) => {
                tabLayouts.current[a.path] = { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width };
                setLayoutTick((t) => t + 1);
              }}
              onPress={() => router.replace(a.path)}
              style={NO_FOCUS_BOX}
              className="min-h-[44px] items-center justify-center px-item active:opacity-60"
            >
              <Text
                numberOfLines={1}
                className={cn(
                  "text-[14px] leading-[20px]",
                  on ? "font-body-semibold text-primary" : "font-body-medium text-muted-foreground",
                )}
              >
                {a.label}
              </Text>
              <View className={cn("mt-[3px] h-[2px] w-full rounded-full", on ? "bg-primary" : "bg-transparent")} />
            </Pressable>
          );
        })}
      </ScrollView>

      {canScrollLeft ? (
        <>
          <LinearGradient
            pointerEvents="none"
            colors={[colors.background, `${colors.background}00`]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 46 }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scroll tabs left"
            onPress={() => scrollBy(-220)}
            style={[
              NO_FOCUS_BOX,
              {
                position: "absolute",
                left: 6,
                top: 5,
                width: 34,
                height: 34,
                borderRadius: 17,
                backgroundColor: colors.card,
                borderWidth: 1,
                borderColor: `${colors.foreground}24`,
                alignItems: "center",
                justifyContent: "center",
                ...(Platform.OS === "web" ? { boxShadow: "0 2px 8px rgba(0,0,0,0.12)" } : {}),
              } as object,
            ]}
            className="active:opacity-70"
          >
            <SymbolIcon {...symbolProps("chevron.left")} size={17} tintColor={colors.foreground} />
          </Pressable>
        </>
      ) : null}

      {canScrollRight ? (
        <>
          <LinearGradient
            pointerEvents="none"
            colors={[`${colors.background}00`, colors.background]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 46 }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scroll tabs right"
            onPress={() => scrollBy(220)}
            style={[
              NO_FOCUS_BOX,
              {
                position: "absolute",
                right: 6,
                top: 5,
                width: 34,
                height: 34,
                borderRadius: 17,
                backgroundColor: colors.card,
                borderWidth: 1,
                borderColor: `${colors.foreground}24`,
                alignItems: "center",
                justifyContent: "center",
                ...(Platform.OS === "web" ? { boxShadow: "0 2px 8px rgba(0,0,0,0.12)" } : {}),
              } as object,
            ]}
            className="active:opacity-70"
          >
            <SymbolIcon {...symbolProps("chevron.right")} size={17} tintColor={colors.foreground} />
          </Pressable>
        </>
      ) : null}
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
          <Text className="text-[15px] leading-[21px] text-foreground">{auth.email} is not on the studio&apos;s admin list, so the studio&apos;s records stay closed to it.</Text>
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