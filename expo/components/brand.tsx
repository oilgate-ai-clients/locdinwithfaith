import { Image } from "expo-image";
import { type SFSymbol, SymbolView } from "expo-symbols";
import type { ReactNode } from "react";
import { Linking, Platform, Pressable, View } from "react-native";

import { useTabBarClearance } from "@/components/floating-tab-bar";

import { Text } from "@/components/ui/Text";
import { business as published } from "@/lib/catalog";
import { useStudio } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { useAppColorScheme, useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

const logoDark = require("../assets/brand/logo-faith-dark.png");
// The light-ground signature has hairline letter tops that vanish when drawn small, so the top bar uses a cut made for that size.
const logoLight = require("../assets/brand/logo-faith-light-small.png");
const instagramMark = require("../assets/brand/instagram.svg");

/** Faith's signature. `onNight` keeps the white-lettered version, for the photograph and other always-dark surfaces. */
export function Signature({ height = 38, onNight = false }: { height?: number; onNight?: boolean }) {
  const dark = useAppColorScheme() === "dark" || onNight;
  return (
    <Image
      source={dark ? logoDark : logoLight}
      style={{ height, aspectRatio: dark ? 682 / 274 : 120 / 38 }}
      contentFit="contain"
      accessibilityLabel="Loc'd In with Faith"
    />
  );
}

/** Bottom room a tab screen's scroll content needs: the phones' own tab bars inset content themselves. */
export function useTabBottomPadding() {
  const clearance = useTabBarClearance();
  return Platform.OS === "web" ? clearance : 20;
}

/** A screen's own title, set in Faith's italic. */
export function ScreenTitle({ children, detail }: { children: string; detail?: string }) {
  return (
    <View className="gap-inline pb-inset pt-stack">
      <Text accessibilityRole="header" className="font-display-italic text-[40px] leading-[48px] text-foreground">
        {children}
      </Text>
      {detail ? <Text className="text-[15px] leading-[21px] text-muted-foreground">{detail}</Text> : null}
    </View>
  );
}

export function SectionTitle({ children, className }: { children: string; className?: string }) {
  return (
    <Text accessibilityRole="header" className={cn("font-display text-[28px] leading-[34px] text-foreground", className)}>
      {children}
    </Text>
  );
}

/** The app's primary action: a full pill in the brand pink. */
export function PillButton({
  label,
  onPress,
  quiet = false,
  disabled = false,
  className,
}: {
  label: string;
  onPress: () => void;
  quiet?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={cn(
        "min-h-[52px] items-center justify-center rounded-full px-margin",
        quiet ? "border-[1px] border-primary active:bg-primary/10" : "bg-primary active:opacity-80",
        disabled && "opacity-50",
        className,
      )}
    >
      <Text className={cn("text-center font-body-semibold text-base", quiet ? "text-primary" : "text-primary-foreground")}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A row that goes somewhere: label, optional detail, chevron. */
export function LinkRow({ icon, label, detail, onPress }: { icon: SFSymbol; label: string; detail?: string; onPress: () => void }) {
  const colors = useThemeColors();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-[56px] flex-row items-center gap-item active:opacity-60">
      <SymbolView {...symbolProps(icon)} size={20} tintColor={colors.primary} />
      <View className="flex-1">
        <Text className="font-body-medium text-base text-foreground">{label}</Text>
        {detail ? <Text variant="caption">{detail}</Text> : null}
      </View>
      <SymbolView {...symbolProps("chevron.right")} size={14} tintColor={colors.mutedForeground} />
    </Pressable>
  );
}

export function Hairline() {
  return <View className="h-hairline bg-foreground/15" />;
}

export function openLink(url: string) {
  Linking.openURL(url).catch(() => undefined);
}

export const contact = {
  call: () => openLink(`tel:${published.phoneDial}`),
  text: () => openLink(`sms:${published.phoneDial}`),
  map: () => openLink(published.mapsUrl),
  instagram: () => openLink(`https://www.instagram.com/${published.instagram}/`),
  personalInstagram: () => openLink(`https://www.instagram.com/${published.personalInstagram}/`),
};

function dial(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `+1${digits}` : `+${digits}`;
}

/** Location and Hours, side by side, with the Instagram mark beside the handle. */
export function VisitBlock({ children }: { children?: ReactNode }) {
  const colors = useThemeColors();
  const { business, hoursLines } = useStudio();
  const map = () => openLink(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${business.street} ${business.city}`)}`);
  return (
    <View className="gap-inset">
      <View className="flex-row gap-inset">
        <View className="flex-1 gap-stack">
          <Text className="font-body-semibold text-[13px] text-muted-foreground">Location</Text>
          <Pressable accessibilityRole="link" accessibilityLabel={`Open map for ${business.street}, ${business.city}`} onPress={map} className="min-h-[44px] active:opacity-60">
            <Text className="text-[15px] leading-[21px] text-foreground">{business.street}</Text>
            <Text className="text-[15px] leading-[21px] text-foreground">{business.city}</Text>
          </Pressable>
          <Pressable accessibilityRole="link" accessibilityLabel={`Call ${business.phone}`} onPress={() => openLink(`tel:${dial(business.phone)}`)} className="min-h-[44px] justify-center active:opacity-60">
            <Text className="font-body-medium text-[15px] text-primary">{business.phone}</Text>
          </Pressable>
        </View>
        <View className="flex-1 gap-stack">
          <Text className="font-body-semibold text-[13px] text-muted-foreground">Hours</Text>
          {hoursLines.map((line) => (
            <View key={line.days}>
              <Text className="text-[15px] leading-[21px] text-foreground">{line.days}</Text>
              <Text className="text-[13px] leading-[18px] text-muted-foreground">{line.time}</Text>
            </View>
          ))}
        </View>
      </View>
      <View className="flex-row flex-wrap gap-x-inset">
        {[
          { handle: business.instagram, open: () => openLink(`https://www.instagram.com/${business.instagram}/`) },
          { handle: business.personalInstagram, open: () => openLink(`https://www.instagram.com/${business.personalInstagram}/`) },
        ].map((ig) => (
          <Pressable key={ig.handle} accessibilityRole="link" accessibilityLabel={`Instagram @${ig.handle}`} onPress={ig.open} className="min-h-[44px] flex-row items-center gap-stack active:opacity-60">
            <Image source={instagramMark} style={{ width: 21, height: 21 }} tintColor={colors.foreground} contentFit="contain" />
            <Text className="font-body-medium text-[15px] text-foreground">@{ig.handle}</Text>
          </Pressable>
        ))}
      </View>
      {children}
    </View>
  );
}

const marks: { name: string; source: number }[] = [
  { name: "Visa", source: require("../assets/payments/visa.svg") },
  { name: "Mastercard", source: require("../assets/payments/mastercard.svg") },
  { name: "American Express", source: require("../assets/payments/amex.svg") },
  { name: "Apple Pay", source: require("../assets/payments/apple-pay.svg") },
  { name: "Google Pay", source: require("../assets/payments/google-pay.svg") },
  { name: "Cash App Pay", source: require("../assets/payments/cash-app-pay.svg") },
  { name: "PayPal", source: require("../assets/payments/paypal.svg") },
  { name: "Venmo", source: require("../assets/payments/venmo.svg") },
];

/** The official payment marks on a clear white strip. They are marks, never buttons. */
export function PaymentMarks() {
  const { payments } = useStudio();
  const shown = marks.filter((m) => payments.includes(m.name));
  if (!shown.length) return null;
  return (
    <View accessibilityLabel={`Accepted: ${shown.map((m) => m.name).join(", ")}`} className="flex-row flex-wrap items-center justify-center gap-item rounded-control bg-white px-inset py-item">
      {shown.map((mark) => (
        <Image key={mark.name} source={mark.source} style={{ width: 44, height: 26 }} contentFit="contain" accessibilityLabel={mark.name} />
      ))}
    </View>
  );
}
