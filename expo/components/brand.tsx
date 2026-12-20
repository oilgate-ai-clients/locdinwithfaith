import { Image } from "expo-image";
import type { SFSymbol } from "expo-symbols";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";
import type { ReactNode } from "react";
import { Linking, Platform, Pressable, View } from "react-native";

import { useTabBarClearance } from "@/components/floating-tab-bar";
import { Text } from "@/components/ui/Text";
import { dialNumber } from "@/lib/api";
import { business as published } from "@/lib/catalog";
import { useStudio } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { useAppColorScheme, useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

const logoDark = require("../assets/brand/logo-faith-dark.png");
// The light-ground signature has hairline letter tops that vanish when drawn small, so the top bar uses a cut made for that size.
const logoLight = require("../assets/brand/logo-faith-light-small.png");
const instagramMark = require("../assets/brand/instagram.svg");

export interface LogoChoice {
  id: string;
  name: string;
  group: string;
  note: string;
}

export const LOGO_CHOICES: LogoChoice[] = [
  { id: "faith-studio-signature", name: "Faith Studio Signature", group: "Official Signature", note: "Original glossy bubblegum calligraphy lockup with sparkle & bow." },
  { id: "editorial-serif", name: "Editorial Serif", group: "Luxury & Minimal", note: "High-contrast serif wordmark paired with italic 'with Faith'." },
  { id: "pink-pill-crest", name: "Pink Foil Pill", group: "Modern & Bold", note: "Crisp high-contrast pill lockup inspired by Faith's booking flyers." },
  { id: "monogram-lf-seal", name: "LF Monogram Seal", group: "Emblem", note: "Circular LF crest paired with stacked Loc'd In with Faith wordmark." },
  { id: "minimal-caps", name: "Clean Studio Caps", group: "Luxury & Minimal", note: "Tracked architectural caps with pink dot divider." },
];

/** Renders a chosen brand logo lockup cleanly for headers and the Decisions preview. */
export function LogoMark({ logoId, height = 38, onNight = false }: { logoId: string; height?: number; onNight?: boolean }) {
  const dark = useAppColorScheme() === "dark" || onNight;
  const ink = dark ? "#FFFFFF" : "#12080D";
  const accent = dark ? "#FF6BB5" : "#9E1457";

  if (logoId === "editorial-serif") {
    return (
      <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-baseline gap-[5px]" style={{ height, justifyContent: "center" }}>
        <Text style={{ color: ink }} className="font-display text-[21px] leading-[24px]">Loc&apos;d In</Text>
        <Text style={{ color: accent }} className="font-display-italic text-[20px] leading-[24px]">with Faith</Text>
      </View>
    );
  }
  if (logoId === "pink-pill-crest") {
    return (
      <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[6px]" style={{ height }}>
        <View style={{ backgroundColor: accent, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
          <Text style={{ color: dark ? "#12080D" : "#FFFFFF" }} className="font-body-bold text-[12px] tracking-[1px]">LOC&apos;D IN</Text>
        </View>
        <Text style={{ color: ink }} className="font-display-italic text-[19px] leading-[22px]">with Faith</Text>
      </View>
    );
  }
  if (logoId === "monogram-lf-seal") {
    return (
      <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[8px]" style={{ height }}>
        <View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: accent, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: accent }} className="font-display-italic text-[14px] leading-[16px]">LF</Text>
        </View>
        <View>
          <Text style={{ color: ink }} className="font-body-bold text-[11px] leading-[13px] tracking-[1.2px]">LOC&apos;D IN</Text>
          <Text style={{ color: accent }} className="font-body-semibold text-[10px] leading-[12px] tracking-[0.8px]">WITH FAITH</Text>
        </View>
      </View>
    );
  }
  if (logoId === "minimal-caps") {
    return (
      <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[6px]" style={{ height }}>
        <Text style={{ color: ink }} className="font-body-bold text-[13px] tracking-[1.4px]">LOC&apos;D IN</Text>
        <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: accent }} />
        <Text style={{ color: accent }} className="font-body-semibold text-[13px] tracking-[1.2px]">FAITH</Text>
      </View>
    );
  }

  return (
    <Image
      source={dark ? logoDark : logoLight}
      style={{ height, aspectRatio: dark ? 682 / 274 : 120 / 38 }}
      contentFit="contain"
      accessibilityLabel="Loc'd In with Faith"
    />
  );
}

/** Faith's active studio signature (respects the Logo Decision saved by studio admins). */
export function Signature({ height = 38, onNight = false }: { height?: number; onNight?: boolean }) {
  const { activeLogo } = useStudio();
  return <LogoMark logoId={activeLogo} height={height} onNight={onNight} />;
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

/** Location and Hours, side by side, respecting public visibility settings. */
export function VisitBlock({ children }: { children?: ReactNode }) {
  const colors = useThemeColors();
  const { business, hoursLines, visibility } = useStudio();
  const map = () => openLink(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${business.street} ${business.city}`)}`);
  const igs = [
    visibility.showBusinessInstagram && business.instagram ? { handle: business.instagram, open: () => openLink(`https://www.instagram.com/${business.instagram}/`) } : null,
    visibility.showPersonalInstagram && business.personalInstagram ? { handle: business.personalInstagram, open: () => openLink(`https://www.instagram.com/${business.personalInstagram}/`) } : null,
  ].filter(Boolean) as { handle: string; open: () => void }[];

  return (
    <View className="gap-inset">
      {visibility.showAddress || visibility.showPhone || visibility.showHours ? (
        <View className="flex-row gap-inset">
          {visibility.showAddress || visibility.showPhone ? (
            <View className="flex-1 gap-stack">
              <Text className="font-body-semibold text-[13px] text-muted-foreground">Location</Text>
              {visibility.showAddress ? (
                <Pressable accessibilityRole="link" accessibilityLabel={`Open map for ${business.street}, ${business.city}`} onPress={map} className="min-h-[44px] active:opacity-60">
                  <Text className="text-[15px] leading-[21px] text-foreground">{business.street}</Text>
                  <Text className="text-[15px] leading-[21px] text-foreground">{business.city}</Text>
                </Pressable>
              ) : null}
              {visibility.showPhone ? (
                <Pressable accessibilityRole="link" accessibilityLabel={`Call ${business.phone}`} onPress={() => openLink(`tel:${dialNumber(business.phone)}`)} className="min-h-[44px] justify-center active:opacity-60">
                  <Text className="font-body-medium text-[15px] text-primary">{business.phone}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {visibility.showHours ? (
            <View className="flex-1 gap-stack">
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
