import { router } from "expo-router";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";
import { useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Signature } from "@/components/brand";
import { Text } from "@/components/ui/Text";
import { useAuth } from "@/lib/auth";
import { symbolProps } from "@/lib/symbols";
import { night, useThemeColors } from "@/lib/theme";

export const TOP_BAR_HEIGHT = 48;

/**
 * The account circle: 25 by 25. A black head on a white circle while nobody is signed in, the person's initial on
 * pink once they are. Its menu is the only home for sign-in, the client account and the studio admin.
 */
function AccountCircle() {
  const insets = useSafeAreaInsets();
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const signedIn = Boolean(auth.session);
  const go = (path: "/sign-in" | "/account" | "/admin" | "/admin/decisions") => {
    setOpen(false);
    router.push(path);
  };
  const items: { label: string; onPress: () => void }[] = signedIn
    ? [
        { label: "My Locs & Bookings", onPress: () => go("/account") },
        ...(auth.isAdmin
          ? [
              { label: "Studio Admin", onPress: () => go("/admin") },
              { label: "Decisions", onPress: () => go("/admin/decisions") },
            ]
          : []),
        {
          label: "Sign out",
          onPress: () => {
            setOpen(false);
            auth.signOut().catch(() => undefined);
            router.dismissTo("/");
          },
        },
      ]
    : [{ label: "Sign in", onPress: () => go("/sign-in") }];
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={signedIn ? `Account, signed in as ${auth.email}` : "Account"}
        aria-expanded={open}
        onPress={() => setOpen(true)}
        className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60"
      >
        {signedIn ? (
          <View className="items-center justify-center" style={{ width: 25, height: 25, borderRadius: 12.5, backgroundColor: night.pink }}>
            <Text style={{ color: night.solid }} className="font-body-bold text-[13px] leading-[16px]">
              {(auth.email[0] ?? "").toUpperCase()}
            </Text>
          </View>
        ) : (
          <View className="items-center justify-end overflow-hidden border-hairline border-black/30" style={{ width: 25, height: 25, borderRadius: 12.5, backgroundColor: night.ink }}>
            <SymbolView {...symbolProps("person.fill")} size={21} tintColor={night.solid} style={{ marginBottom: -3 }} />
          </View>
        )}
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable accessibilityRole="button" accessibilityLabel="Close account menu" onPress={() => setOpen(false)} style={{ flex: 1 }}>
          <View
            accessibilityRole="menu"
            className="rounded-card border-hairline border-foreground/20 bg-card px-inset py-stack"
            style={{ position: "absolute", top: insets.top + TOP_BAR_HEIGHT, right: 12, width: 232 }}
          >
            <Text numberOfLines={1} className="py-stack font-body-semibold text-[15px] text-card-foreground">
              {signedIn ? auth.email : "Not signed in"}
            </Text>
            {items.map((item) => (
              <Pressable key={item.label} accessibilityRole="menuitem" onPress={item.onPress} className="min-h-[44px] justify-center active:opacity-60">
                <Text className="font-body-medium text-base text-primary">{item.label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

/**
 * The single-line top bar: Faith's signature at the left (after Back on a pushed screen) and the account circle at
 * the top-right. Navigation lives in the bottom tab bar; there is no menu button here.
 * `onNight` is for sitting over the photograph; it then has no ground of its own.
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
      <View style={{ height: TOP_BAR_HEIGHT }} className="flex-row items-center justify-between">
        <View className="flex-row items-center">
          {back ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60">
              <SymbolView {...symbolProps("chevron.left")} size={22} tintColor={ink} />
            </Pressable>
          ) : (
            <View style={{ width: 12 }} />
          )}
          <Signature height={38} onNight={onNight} />
        </View>
        <AccountCircle />
      </View>
    </View>
  );
}
