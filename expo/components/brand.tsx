import { Image } from "expo-image";
import type { SFSymbol } from "expo-symbols";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";
import type { ReactNode } from "react";
import { Linking, Platform, Pressable, useWindowDimensions, View } from "react-native";

import { useTabBarClearance } from "@/components/floating-tab-bar";
import { Text } from "@/components/ui/Text";
import { dialNumber } from "@/lib/api";
import { business as published } from "@/lib/catalog";
import { useStudio } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { useAppColorScheme, useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

const instagramMark = require("../assets/brand/instagram.svg");
import { LOGO_CHOICES, type LogoChoice, LogoMark } from "./logo-gallery";
export { LOGO_CHOICES, type LogoChoice, LogoMark };

/** Faith's active studio signature (respects the Logo Decision saved by studio admins). */
export function Signature({ height = 38, onNight = false }: { height?: number; onNight?: boolean }) {
  const { activeLogo } = useStudio();
  return <LogoMark logoId={activeLogo} height={height} onNight={onNight ? true : undefined} />;
}

/** Crisp inline SVG star row for reviews. */
export function StarRow({ rating, size = 14 }: { rating: number; size?: number }) {
  const colors = useThemeColors();
  const safe = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return (
    <View accessibilityLabel={`${safe} out of 5 stars`} className="flex-row items-center gap-[2px]">
      {[1, 2, 3, 4, 5].map((i) => (
        <SymbolView
          key={i}
          {...symbolProps(i <= safe ? "star.fill" : "star")}
          size={size}
          tintColor={i <= safe ? colors.primary : colors.mutedForeground}
        />
      ))}
    </View>
  );
}

/** Bottom room a tab screen's scroll content needs: the phones' own tab bars inset content themselves. */
export function useTabBottomPadding() {
  const clearance = useTabBarClearance();
  return Platform.OS === "web" ? clearance : 20;
}

/** A screen's own title, set in Faith's italic. */
export function ScreenTitle({ children }: { children: string; detail?: string }) {
  return (
    <View className="pb-inset pt-stack">
      <Text accessibilityRole="header" className="font-display-italic text-[40px] leading-[48px] text-foreground">
        {children}
      </Text>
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

/** Location and Hours, stacked on narrow phones and side by side on wider screens, respecting public visibility settings. */
export function VisitBlock({ children }: { children?: ReactNode }) {
  const colors = useThemeColors();
  const { width } = useWindowDimensions();
  const stacked = width < 520;
  const { business, hoursLines, visibility } = useStudio();
  const privateArea = !visibility.showAddress;
  const map = () => openLink(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${business.street} ${business.city}`)}`);
  const igs = [
    visibility.showBusinessInstagram && business.instagram ? { handle: business.instagram, open: () => openLink(`https://www.instagram.com/${business.instagram}/`) } : null,
    visibility.showPersonalInstagram && business.personalInstagram ? { handle: business.personalInstagram, open: () => openLink(`https://www.instagram.com/${business.personalInstagram}/`) } : null,
  ].filter(Boolean) as { handle: string; open: () => void }[];

  return (
    <View className="gap-inset">
      {visibility.showAddress || visibility.showPhone || visibility.showHours ? (
        <View className={stacked ? "gap-inset" : "flex-row gap-inset"}>
          {visibility.showAddress || visibility.showPhone ? (
            <View className={stacked ? "gap-stack" : "flex-1 gap-stack"}>
              <Text className="font-body-semibold text-[13px] text-muted-foreground">Location</Text>
              {visibility.showAddress ? (
                privateArea ? (
                  <View className="min-h-[44px] justify-center">
                    <Text className="text-[15px] leading-[21px] text-foreground">Home Studio · Central Phoenix</Text>
                    <Text className="text-[12px] leading-[17px] text-muted-foreground">Exact address sent after booking</Text>
                  </View>
                ) : (
                  <Pressable accessibilityRole="link" accessibilityLabel={`Open map for ${business.street}, ${business.city}`} onPress={map} className="min-h-[44px] active:opacity-60">
                    <Text className="text-[15px] leading-[21px] text-foreground">{business.street}</Text>
                    <Text className="text-[15px] leading-[21px] text-foreground">{business.city}</Text>
                  </Pressable>
                )
              ) : null}
              {visibility.showPhone ? (
                <Pressable accessibilityRole="link" accessibilityLabel={`Call ${business.phone}`} onPress={() => openLink(`tel:${dialNumber(business.phone)}`)} className="min-h-[44px] justify-center active:opacity-60">
                  <Text className="font-body-medium text-[15px] text-primary">{business.phone}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {visibility.showHours ? (
            <View className={stacked ? "gap-stack" : "flex-1 gap-stack"}>
              <Text className="font-body-semibold text-[13px] text-muted-foreground">Hours</Text>
              {hoursLines.map((line) => (
                <View key={line.days}>
                  <Text className="text-[15px] leading-[21px] text-foreground">{line.days}</Text>
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">{line.time}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      {igs.length ? (
        <View className="flex-row flex-wrap gap-x-inset">
          {igs.map((ig) => (
            <Pressable key={ig.handle} accessibilityRole="link" accessibilityLabel={`Instagram @${ig.handle}`} onPress={ig.open} className="min-h-[44px] flex-row items-center gap-stack active:opacity-60">
              <Image source={instagramMark} style={{ width: 21, height: 21 }} tintColor={colors.foreground} contentFit="contain" />
              <Text className="font-body-medium text-[15px] text-foreground">@{ig.handle}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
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
