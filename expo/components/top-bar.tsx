import { router } from "expo-router";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";
import { useState } from "react";
import { Modal, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Signature } from "@/components/brand";
import { Text } from "@/components/ui/Text";
import { useAuth } from "@/lib/auth";
import { useStudio } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { night, useThemeColors } from "@/lib/theme";

export const TOP_BAR_HEIGHT = 48;

const NO_FOCUS_BOX =
  Platform.OS === "web"
    ? ({
        outlineStyle: "none",
        outlineWidth: 0,
        boxShadow: "none",
        borderWidth: 0,
        borderColor: "transparent",
      } as object)
    : { borderWidth: 0 };

/**
 * The account circle: 28 by 28. A clean person icon while nobody is signed in, the person's initial on pink
 * once they are - NO square border or focus box around it.
 */
function AccountCircle() {
  const insets = useSafeAreaInsets();
  const auth = useAuth();
  const { pendingDecisionsCount } = useStudio();
  const [open, setOpen] = useState(false);
  const signedIn = Boolean(auth.session);
  const go = (path: "/sign-in" | "/account" | "/admin" | "/admin/settings" | "/admin/decisions") => {
    setOpen(false);
    router.push(path);
  };
  // Launch Decisions sits on its own, directly below Sign Out and apart from Settings (owner order, 2026-12-21).
  const items: { label: string; badge?: string; separated?: boolean; onPress: () => void }[] = signedIn
    ? [
        ...(auth.isAdmin
          ? [
              { label: "Settings", onPress: () => go("/admin/settings") },
              { label: "Studio Admin", onPress: () => go("/admin") },
            ]
          : []),
        { label: "My Locs & Bookings", onPress: () => go("/account") },
        {
          label: "Sign Out",
          onPress: () => {
            setOpen(false);
            auth.signOut().catch(() => undefined);
            router.dismissTo("/");
          },
        },
        ...(auth.isAdmin
          ? [
              {
                label: "Decisions",
                badge: pendingDecisionsCount > 0 ? `${pendingDecisionsCount} left` : "Ready",
                separated: true,
                onPress: () => go("/admin/decisions"),
              },
            ]
          : []),
      ]
    : [{ label: "Sign In", onPress: () => go("/sign-in") }];

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={signedIn ? `Account, signed in as ${auth.email}` : "Account"}
        aria-expanded={open}
        onPress={() => setOpen(true)}
        style={NO_FOCUS_BOX}
        className="faith-avatar-btn min-h-[44px] min-w-[44px] items-center justify-center rounded-full active:opacity-70"
      >
        {signedIn ? (
          <View
            className="items-center justify-center"
            style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: night.pink, borderWidth: 0 }}
          >
            <Text style={{ color: night.solid }} className="font-body-bold text-[13px] leading-[16px]">
              {(auth.email[0] ?? "").toUpperCase()}
            </Text>
          </View>
        ) : (
          <View
            className="items-center justify-end overflow-hidden"
            style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: night.ink, borderWidth: 0 }}
          >
            <SymbolView {...symbolProps("person.fill")} size={23} tintColor={night.solid} style={{ marginBottom: -3 }} />
          </View>
        )}
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable accessibilityRole="button" accessibilityLabel="Close account menu" onPress={() => setOpen(false)} style={{ flex: 1 }}>
          <View
            accessibilityRole="menu"
            className="rounded-card border-hairline border-foreground/20 bg-card px-inset py-stack"
            style={{ position: "absolute", top: insets.top + TOP_BAR_HEIGHT, right: 12, width: 248 }}
          >
            <View className="py-stack gap-[2px]">
              {signedIn ? (
                <>
                  <Text numberOfLines={1} className="font-body-semibold text-[15px] text-card-foreground">
                    {((auth.session?.user?.user_metadata as { full_name?: string; name?: string } | undefined)?.full_name ||
                      (auth.session?.user?.user_metadata as { full_name?: string; name?: string } | undefined)?.name ||
                      auth.email.split("@")[0])}
                  </Text>
                  <Text numberOfLines={1} className="font-body text-[12px] text-muted-foreground">
                    {auth.email}
                  </Text>
                </>
              ) : (
                <Text numberOfLines={1} className="font-body-semibold text-[15px] text-card-foreground">
                  Not Signed In
                </Text>
              )}
            </View>
            {items.map((item) => (
              <Pressable
                key={item.label}
                accessibilityRole="menuitem"
                onPress={item.onPress}
                style={item.separated ? [NO_FOCUS_BOX, { marginTop: 4, borderTopWidth: 1, borderTopColor: "rgba(128,128,128,0.25)" }] : NO_FOCUS_BOX}
                className="min-h-[44px] flex-row items-center justify-between gap-item active:opacity-60"
              >
                <Text className="font-body-medium text-base text-primary">{item.label}</Text>
                {item.badge ? (
                  <View
                    className="rounded-full px-stack py-[2px]"
                    style={{ backgroundColor: item.badge === "Ready" ? "rgba(158,20,87,0.12)" : "#9E1457" }}
                  >
                    <Text
                      className="font-body-bold text-[11px] leading-[14px]"
                      style={{ color: item.badge === "Ready" ? "#9E1457" : "#FFFFFF" }}
                    >
                      {item.badge}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

/**
 * Single-line top bar with the brand logo centered across every screen, Back balanced on the left (when shown),
 * and the clean round account circle on the right (no square border, no hamburger menu).
 */
export function TopBar({ back = false, onNight = false, floating = false }: { back?: boolean; onNight?: boolean; floating?: boolean }) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const ink = onNight ? night.ink : colors.foreground;
  return (
    <View
      className={onNight ? undefined : "bg-background"}
      style={[
        { paddingTop: insets.top, paddingHorizontal: 8 },
        floating ? { position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 } : null,
      ]}
    >
      <View style={{ height: TOP_BAR_HEIGHT, position: "relative", justifyContent: "center" }}>
        {/* Center slot: dead-center logo regardless of left/right control presence */}
        <View
          pointerEvents="box-none"
          nativeID="faith-header-logo"
          style={{
            position: "absolute",
            left: 52,
            right: 52,
            top: 0,
            bottom: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Signature height={36} onNight={onNight} />
        </View>

        {/* Left slot: Back button only when requested (zero hamburger menu) */}
        <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, justifyContent: "center" }}>
          {back ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
              style={NO_FOCUS_BOX}
              className="min-h-[44px] min-w-[44px] items-center justify-center rounded-full active:opacity-60"
            >
              <SymbolView {...symbolProps("chevron.left")} size={22} tintColor={ink} />
            </Pressable>
          ) : null}
        </View>

        {/* Right slot: Clean round account circle */}
        <View style={{ position: "absolute", right: 0, top: 0, bottom: 0, justifyContent: "center" }}>
          <AccountCircle />
        </View>
      </View>
    </View>
  );
}