import { Image } from "expo-image";
import { View } from "react-native";
import Svg, { Circle, Ellipse, Path } from "react-native-svg";

import { Text } from "@/components/ui/Text";
import { useAppColorScheme } from "@/lib/theme";

const logoDark = require("../assets/brand/logo-faith-dark.png");
const logoLight = require("../assets/brand/logo-faith-light-small.png");

export interface LogoChoice {
  id: string;
  name: string;
  group: "Signature & Flyer" | "Editorial & Luxury" | "Marks & Emblems" | "Modern & Minimal";
  note: string;
}

export const LOGO_CHOICES: LogoChoice[] = [
  { id: "faith-studio-signature", name: "Faith Studio Signature", group: "Signature & Flyer", note: "Original glossy bubblegum calligraphy lockup with sparkle & bow." },
  { id: "flyer-chrome-pink", name: "Flyer Chrome Spark", group: "Signature & Flyer", note: "4-point sparkle beside bold serif LOC'D IN and script with heart." },
  { id: "flyer-stacked-crest", name: "Flyer Stacked Crest", group: "Signature & Flyer", note: "Twin hairline rules flanking tracked capitals over flowing script." },
  { id: "neon-gloss-script", name: "Hot Pink Script Glow", group: "Signature & Flyer", note: "Double four-point stars framing stacked wordmark and bright italic." },
  { id: "chrome-heart-badge", name: "Chrome Heart Emblem", group: "Signature & Flyer", note: "Solid circular heart badge paired with two-tier studio lettering." },
  { id: "pink-foil-bar", name: "Glossy Pink Foil Pill", group: "Signature & Flyer", note: "Flyer-inspired solid foil pill LOC'D IN paired with script Faith." },
  { id: "sparkle-marquee", name: "Sparkle Marquee", group: "Signature & Flyer", note: "Symmetrical sparkle stars framing single-line editorial lockup." },
  { id: "editorial-hairline", name: "Editorial Pink Frame", group: "Editorial & Luxury", note: "Fine salon-card hairline rectangle enclosing inline serif pairing." },
  { id: "monogram-lf-seal", name: "LF Monogram Seal", group: "Editorial & Luxury", note: "Double-ring circular LF crest with stacked PHX studio title." },
  { id: "bow-chrome-classic", name: "Signature Bow Classic", group: "Editorial & Luxury", note: "Delicate vector ribbon bow centered over clean serif wordmark." },
  { id: "ribbon-underline", name: "Calligraphic Swoosh", group: "Editorial & Luxury", note: "Inline wordmark anchored by a sweeping curved pink underline." },
  { id: "arched-studio-crest", name: "Arched Studio Crest", group: "Editorial & Luxury", note: "Architectural eyebrow over wide serif LOC'D IN with Faith." },
  { id: "loc-twist-mark", name: "Intertwined Loc Emblem", group: "Marks & Emblems", note: "3-strand twisted loc icon inside a rounded square frame." },
  { id: "double-heart-flyer", name: "Double Heart Flyer", group: "Marks & Emblems", note: "Twin outlined hearts flanking mixed uppercase and italic type." },
  { id: "crown-loc-emblem", name: "Crown & Script Lockup", group: "Marks & Emblems", note: "Minimal hairline crown perched above Faith's signature lockup." },
  { id: "studio-stamp", name: "PHX Studio Stamp", group: "Marks & Emblems", note: "Bold rounded PHX postal stamp paired with stacked wordmark." },
  { id: "ticket-label", name: "Glossy Flyer Ticket", group: "Marks & Emblems", note: "Two-tone salon ticket stub with heart detail and bold caps." },
  { id: "reverse-pink-pill", name: "Solid Studio Pill", group: "Marks & Emblems", note: "High-contrast solid accent pill containing inverted serif + italic." },
  { id: "phx-loctician-tag", name: "PHX Loctician Tag", group: "Modern & Minimal", note: "Crisp wordmark grounded by a micro retwists & reattachments ribbon." },
  { id: "gloss-italic-bold", name: "Bold Cormorant Italic", group: "Modern & Minimal", note: "High-fashion oversized serif-italic pairing without ornament." },
  { id: "split-divider", name: "Vertical Bar Split", group: "Modern & Minimal", note: "Clean architectural vertical bar separating LOC'D IN and Faith." },
  { id: "diamond-monogram", name: "Diamond F Crest", group: "Modern & Minimal", note: "Rotated geometric diamond F emblem paired with inline text." },
  { id: "y2k-star-heart", name: "Y2K Spark & Heart", group: "Modern & Minimal", note: "Playful sparkle + bold caps + filled heart + Faith rhythm." },
  { id: "minimal-dots", name: "Glowing Dot Wordmark", group: "Modern & Minimal", note: "Tracked luxury capitals linked by a refined pink dot divider." },
];

function SparkIcon({ color, size = 12 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path fill={color} d="M12 1.5c.8 6.4 3.1 8.7 9.5 9.5-6.4.8-8.7 3.1-9.5 9.5-.8-6.4-3.1-8.7-9.5-9.5 6.4-.8 8.7-3.1 9.5-9.5z" />
    </Svg>
  );
}

function HeartIcon({ color, size = 12, filled = false }: { color: string; size?: number; filled?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {filled ? (
        <Path fill={color} d="M12 20.5C7 16.5 3.2 12.8 3.2 8.6A4.7 4.7 0 0 1 7.9 3.9c1.9 0 3.4 1 4.1 2.4.7-1.4 2.2-2.4 4.1-2.4a4.7 4.7 0 0 1 4.7 4.7c0 4.2-3.8 7.9-8.8 11.9z" />
      ) : (
        <Path fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" d="M12 20.2C7.2 16.4 3.5 13 3.5 8.8A4.6 4.6 0 0 1 8 4.2c1.8 0 3.2 1 4 2.4.8-1.4 2.2-2.4 4-2.4a4.6 4.6 0 0 1 4.5 4.6c0 4.2-3.7 7.6-8.5 11.4z" />
      )}
    </Svg>
  );
}

function BowIcon({ color, width = 22, height = 13 }: { color: string; width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 48 30">
      <Path fill={color} d="M24 13.5C18.5 5 6.5 1 3.2 6.2.6 10.4 4.8 17.6 24 15.2zM24 13.5C29.5 5 41.5 1 44.8 6.2c2.6 4.2-1.6 11.4-20.8 9z" opacity={0.95} />
      <Path fill={color} d="M22.2 15.5 15 28.5l4.6-1.6 2.3 3.1 2.6-14.2zM25.8 15.5 33 28.5l-4.6-1.6-2.3 3.1-2.6-14.2z" opacity={0.8} />
      <Ellipse cx="24" cy="14.3" rx="3.4" ry="3.1" fill={color} />
    </Svg>
  );
}

function CrownIcon({ color, width = 20, height = 12 }: { color: string; width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 28 18">
      <Path fill="none" stroke={color} strokeWidth={1.9} strokeLinejoin="round" strokeLinecap="round" d="M3 14.5 5 5l6 4.5L14 3l3 6.5L23 5l2 9.5z" />
    </Svg>
  );
}

function LocIcon({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28">
      <Path fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" d="M9 4c4 3 4 7 0 10s-4 7 0 10M19 4c-4 3-4 7 0 10s4 7 0 10M14 3v22" />
    </Svg>
  );
}

function SwooshIcon({ color, width = 128, height = 8 }: { color: string; width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 180 14" preserveAspectRatio="none">
      <Path fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" d="M4 10Q68 1 176 7" />
    </Svg>
  );
}

function ArchIcon({ color, width = 112, height = 8 }: { color: string; width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 140 12" preserveAspectRatio="none">
      <Path fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" d="M4 10 Q70 1 136 10" />
    </Svg>
  );
}

/** Renders any of the 24 distinct brand logo lockups cleanly for headers and the Decisions preview. */
export function LogoMark({ logoId, height = 36, onNight }: { logoId: string; height?: number; onNight?: boolean }) {
  const scheme = useAppColorScheme();
  const dark = onNight ?? (scheme === "dark");
  const ink = dark ? "#FFFFFF" : "#12080D";
  const accent = dark ? "#FF6BB5" : "#9E1457";
  const soft = dark ? "#FF9ECF" : "#D63384";
  const onAccent = dark ? "#12080D" : "#FFFFFF";
  const s = height / 36;

  switch (logoId) {
    case "flyer-chrome-pink":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[5px]" style={{ height }}>
          <SparkIcon color={accent} size={Math.round(13 * s)} />
          <View className="items-center">
            <Text numberOfLines={1} style={{ color: ink, fontSize: 13 * s, lineHeight: 14 * s, letterSpacing: 1.4 }} className="font-display">LOC&apos;D IN</Text>
            <View className="flex-row items-center gap-[3px]" style={{ marginTop: -1 }}>
              <Text numberOfLines={1} style={{ color: accent, fontSize: 14 * s, lineHeight: 15 * s }} className="font-display-italic">with Faith</Text>
              <HeartIcon color={soft} size={Math.round(9 * s)} />
            </View>
          </View>
        </View>
      );
    case "flyer-stacked-crest":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="items-center justify-center" style={{ height }}>
          <View className="flex-row items-center gap-[6px]">
            <View style={{ width: 16 * s, height: 1, backgroundColor: accent }} />
            <Text numberOfLines={1} style={{ color: ink, fontSize: 9.5 * s, lineHeight: 11 * s, letterSpacing: 2 }} className="font-body-bold">LOC&apos;D IN</Text>
            <View style={{ width: 16 * s, height: 1, backgroundColor: accent }} />
          </View>
          <Text numberOfLines={1} style={{ color: accent, fontSize: 18 * s, lineHeight: 20 * s, marginTop: -1 }} className="font-display-italic">with Faith</Text>
        </View>
      );
    case "neon-gloss-script":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[6px]" style={{ height }}>
          <SparkIcon color={soft} size={Math.round(11 * s)} />
          <View className="items-center">
            <Text numberOfLines={1} style={{ color: ink, fontSize: 11 * s, lineHeight: 12 * s, letterSpacing: 2.2 }} className="font-body-bold">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 16.5 * s, lineHeight: 18 * s }} className="font-display-italic">with Faith</Text>
          </View>
          <SparkIcon color={accent} size={Math.round(9 * s)} />
        </View>
      );
    case "chrome-heart-badge":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[7px]" style={{ height }}>
          <View style={{ width: 26 * s, height: 26 * s, borderRadius: 13 * s, backgroundColor: accent, alignItems: "center", justifyContent: "center" }}>
            <HeartIcon color={onAccent} size={Math.round(13 * s)} filled />
          </View>
          <View>
            <Text numberOfLines={1} style={{ color: ink, fontSize: 11.5 * s, lineHeight: 13 * s, letterSpacing: 1.2 }} className="font-body-bold">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 13.5 * s, lineHeight: 14 * s }} className="font-display-italic">with Faith</Text>
          </View>
        </View>
      );
    case "pink-foil-bar":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[6px]" style={{ height }}>
          <View style={{ backgroundColor: accent, borderRadius: 999, paddingHorizontal: 9 * s, paddingVertical: 3 * s }}>
            <Text numberOfLines={1} style={{ color: onAccent, fontSize: 10.5 * s, lineHeight: 12 * s, letterSpacing: 1.2 }} className="font-body-bold">LOC&apos;D IN</Text>
          </View>
          <Text numberOfLines={1} style={{ color: ink, fontSize: 17 * s, lineHeight: 20 * s }} className="font-display-italic">with Faith</Text>
        </View>
      );
    case "sparkle-marquee":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[5px]" style={{ height }}>
          <SparkIcon color={accent} size={Math.round(10 * s)} />
          <Text numberOfLines={1} style={{ color: ink, fontSize: 12 * s, lineHeight: 14 * s, letterSpacing: 1.2 }} className="font-body-bold">LOC&apos;D IN</Text>
          <Text numberOfLines={1} style={{ color: accent, fontSize: 16 * s, lineHeight: 18 * s }} className="font-display-italic">Faith</Text>
          <SparkIcon color={accent} size={Math.round(10 * s)} />
        </View>
      );
    case "editorial-hairline":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center justify-center gap-[5px]" style={{ height: 28 * s, borderWidth: 1, borderColor: accent, paddingHorizontal: 10 * s, borderRadius: 2 }}>
          <Text numberOfLines={1} style={{ color: ink, fontSize: 11 * s, letterSpacing: 1.4 }} className="font-body-semibold">LOC&apos;D IN</Text>
          <Text style={{ color: accent, fontSize: 12 * s }}>·</Text>
          <Text numberOfLines={1} style={{ color: accent, fontSize: 14 * s }} className="font-display-italic">with Faith</Text>
        </View>
      );
    case "monogram-lf-seal":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[7px]" style={{ height }}>
          <View style={{ width: 28 * s, height: 28 * s, borderRadius: 14 * s, borderWidth: 1.5, borderColor: accent, alignItems: "center", justifyContent: "center" }}>
            <Svg width={28 * s} height={28 * s} viewBox="0 0 28 28" style={{ position: "absolute" }}>
              <Circle cx="14" cy="14" r="10.5" fill="none" stroke={accent} strokeWidth={0.6} strokeDasharray="2 1.5" />
            </Svg>
            <Text style={{ color: accent, fontSize: 11.5 * s, lineHeight: 13 * s }} className="font-display-italic">LF</Text>
          </View>
          <View>
            <Text numberOfLines={1} style={{ color: ink, fontSize: 11 * s, lineHeight: 12 * s, letterSpacing: 1.3 }} className="font-body-bold">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 8.5 * s, lineHeight: 10 * s, letterSpacing: 1.1 }} className="font-body-semibold">WITH FAITH · PHX</Text>
          </View>
        </View>
      );
    case "bow-chrome-classic":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="items-center justify-center" style={{ height }}>
          <BowIcon color={accent} width={Math.round(20 * s)} height={Math.round(12 * s)} />
          <View className="flex-row items-baseline gap-[4px]" style={{ marginTop: -2 }}>
            <Text numberOfLines={1} style={{ color: ink, fontSize: 12 * s, lineHeight: 14 * s, letterSpacing: 1 }} className="font-display">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 14 * s, lineHeight: 16 * s }} className="font-display-italic">with Faith</Text>
          </View>
        </View>
      );
    case "ribbon-underline":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="items-center justify-center" style={{ height }}>
          <View className="flex-row items-baseline gap-[5px]">
            <Text numberOfLines={1} style={{ color: ink, fontSize: 14 * s, lineHeight: 16 * s, letterSpacing: 1.1 }} className="font-display">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 16 * s, lineHeight: 18 * s }} className="font-display-italic">with Faith</Text>
          </View>
          <SwooshIcon color={accent} width={Math.round(122 * s)} height={Math.round(7 * s)} />
        </View>
      );
    case "arched-studio-crest":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="items-center justify-center" style={{ height }}>
          <ArchIcon color={accent} width={Math.round(98 * s)} height={Math.round(7 * s)} />
          <Text numberOfLines={1} style={{ color: accent, fontSize: 7.5 * s, lineHeight: 9 * s, letterSpacing: 1.6 }} className="font-body-bold">PHOENIX LOCTICIAN</Text>
          <Text numberOfLines={1} style={{ color: ink, fontSize: 13.5 * s, lineHeight: 15 * s }} className="font-display">
            Loc&apos;d In <Text style={{ color: accent }} className="font-display-italic">with Faith</Text>
          </Text>
        </View>
      );
    case "loc-twist-mark":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[7px]" style={{ height }}>
          <View style={{ width: 26 * s, height: 26 * s, borderRadius: 7 * s, borderWidth: 1.4, borderColor: accent, alignItems: "center", justifyContent: "center" }}>
            <LocIcon color={accent} size={Math.round(17 * s)} />
          </View>
          <View>
            <Text numberOfLines={1} style={{ color: ink, fontSize: 11 * s, lineHeight: 12 * s, letterSpacing: 1.3 }} className="font-body-bold">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 13.5 * s, lineHeight: 15 * s }} className="font-display-italic">with Faith</Text>
          </View>
        </View>
      );
    case "double-heart-flyer":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[5px]" style={{ height }}>
          <HeartIcon color={accent} size={Math.round(10 * s)} />
          <Text numberOfLines={1} style={{ color: ink, fontSize: 12 * s, lineHeight: 14 * s, letterSpacing: 1.1 }} className="font-body-bold">LOC&apos;D IN</Text>
          <Text numberOfLines={1} style={{ color: accent, fontSize: 15.5 * s, lineHeight: 17 * s }} className="font-display-italic">Faith</Text>
          <HeartIcon color={accent} size={Math.round(10 * s)} />
        </View>
      );
    case "crown-loc-emblem":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="items-center justify-center" style={{ height }}>
          <CrownIcon color={accent} width={Math.round(19 * s)} height={Math.round(11 * s)} />
          <View className="flex-row items-baseline gap-[4px]">
            <Text numberOfLines={1} style={{ color: ink, fontSize: 12 * s, lineHeight: 13 * s, letterSpacing: 1.1 }} className="font-body-bold">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 15 * s, lineHeight: 16 * s }} className="font-display-italic">with Faith</Text>
          </View>
        </View>
      );
    case "studio-stamp":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[7px]" style={{ height }}>
          <View style={{ borderRadius: 5 * s, backgroundColor: accent, paddingHorizontal: 6 * s, paddingVertical: 4 * s }}>
            <Text style={{ color: onAccent, fontSize: 9.5 * s, lineHeight: 11 * s, letterSpacing: 1 }} className="font-body-bold">PHX</Text>
          </View>
          <View>
            <Text numberOfLines={1} style={{ color: ink, fontSize: 12 * s, lineHeight: 13 * s, letterSpacing: 1 }} className="font-display">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 9 * s, lineHeight: 10 * s, letterSpacing: 1.5 }} className="font-body-semibold">WITH FAITH</Text>
          </View>
        </View>
      );
    case "ticket-label":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center overflow-hidden" style={{ height: 26 * s, borderRadius: 6 * s, borderWidth: 1.2, borderColor: accent }}>
          <View style={{ backgroundColor: accent, paddingHorizontal: 8 * s, height: "100%", justifyContent: "center" }}>
            <Text numberOfLines={1} style={{ color: onAccent, fontSize: 10 * s, letterSpacing: 1 }} className="font-body-bold">LOC&apos;D IN</Text>
          </View>
          <View className="flex-row items-center gap-[3px]" style={{ paddingHorizontal: 8 * s, height: "100%" }}>
            <Text numberOfLines={1} style={{ color: ink, fontSize: 9.5 * s, letterSpacing: 0.9 }} className="font-body-bold">FAITH</Text>
            <HeartIcon color={accent} size={Math.round(8.5 * s)} filled />
          </View>
        </View>
      );
    case "reverse-pink-pill":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-baseline gap-[4px] rounded-full" style={{ backgroundColor: accent, paddingHorizontal: 13 * s, paddingVertical: 5 * s }}>
          <Text numberOfLines={1} style={{ color: onAccent, fontSize: 11 * s, lineHeight: 13 * s, letterSpacing: 1 }} className="font-body-bold">LOC&apos;D IN</Text>
          <Text numberOfLines={1} style={{ color: onAccent, fontSize: 14 * s, lineHeight: 16 * s }} className="font-display-italic">with Faith</Text>
        </View>
      );
    case "phx-loctician-tag":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="items-center justify-center" style={{ height }}>
          <Text numberOfLines={1} style={{ color: ink, fontSize: 13.5 * s, lineHeight: 15 * s, letterSpacing: 0.8 }} className="font-display">
            LOC&apos;D IN <Text style={{ color: accent }} className="font-display-italic">with Faith</Text>
          </Text>
          <View style={{ backgroundColor: dark ? "rgba(255,107,181,0.18)" : "rgba(158,20,87,0.1)", borderRadius: 999, paddingHorizontal: 7 * s, paddingVertical: 1, marginTop: 2 }}>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 7 * s, lineHeight: 9 * s, letterSpacing: 1.2 }} className="font-body-bold">RETWISTS · REATTACHMENTS · PHX</Text>
          </View>
        </View>
      );
    case "gloss-italic-bold":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-baseline justify-center gap-[5px]" style={{ height }}>
          <Text numberOfLines={1} style={{ color: ink, fontSize: 20 * s, lineHeight: 23 * s }} className="font-display">Loc&apos;d In</Text>
          <Text numberOfLines={1} style={{ color: accent, fontSize: 19 * s, lineHeight: 23 * s }} className="font-display-italic">with Faith</Text>
        </View>
      );
    case "split-divider":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[8px]" style={{ height }}>
          <Text numberOfLines={1} style={{ color: ink, fontSize: 12 * s, lineHeight: 14 * s, letterSpacing: 1.4 }} className="font-body-bold">LOC&apos;D IN</Text>
          <View style={{ width: 2, height: 18 * s, borderRadius: 1, backgroundColor: accent }} />
          <Text numberOfLines={1} style={{ color: accent, fontSize: 17 * s, lineHeight: 19 * s }} className="font-display-italic">Faith</Text>
        </View>
      );
    case "diamond-monogram":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[9px]" style={{ height }}>
          <View style={{ width: 19 * s, height: 19 * s, borderRadius: 3 * s, borderWidth: 1.4, borderColor: accent, transform: [{ rotate: "45deg" }], alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: accent, fontSize: 10.5 * s, lineHeight: 12 * s, transform: [{ rotate: "-45deg" }] }} className="font-display-italic">F</Text>
          </View>
          <View className="flex-row items-baseline gap-[4px]">
            <Text numberOfLines={1} style={{ color: ink, fontSize: 12 * s, letterSpacing: 1 }} className="font-body-bold">LOC&apos;D IN</Text>
            <Text numberOfLines={1} style={{ color: accent, fontSize: 14 * s }} className="font-display-italic">with Faith</Text>
          </View>
        </View>
      );
    case "y2k-star-heart":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[4px]" style={{ height }}>
          <SparkIcon color={accent} size={Math.round(11 * s)} />
          <Text numberOfLines={1} style={{ color: ink, fontSize: 12 * s, letterSpacing: 1 }} className="font-display">LOC&apos;D IN</Text>
          <HeartIcon color={soft} size={Math.round(10 * s)} filled />
          <Text numberOfLines={1} style={{ color: accent, fontSize: 16 * s }} className="font-display-italic">Faith</Text>
        </View>
      );
    case "minimal-dots":
      return (
        <View accessibilityLabel="Loc'd In with Faith" className="flex-row items-center gap-[6px]" style={{ height }}>
          <Text numberOfLines={1} style={{ color: ink, fontSize: 11.5 * s, letterSpacing: 1.6 }} className="font-body-bold">LOC&apos;D IN</Text>
          <View className="flex-row items-center gap-[3px]">
            <View style={{ width: 3.5 * s, height: 3.5 * s, borderRadius: 2, backgroundColor: accent, opacity: 0.45 }} />
            <View style={{ width: 5 * s, height: 5 * s, borderRadius: 2.5, backgroundColor: accent }} />
            <View style={{ width: 3.5 * s, height: 3.5 * s, borderRadius: 2, backgroundColor: accent, opacity: 0.45 }} />
          </View>
          <Text numberOfLines={1} style={{ color: accent, fontSize: 11.5 * s, letterSpacing: 1.4 }} className="font-body-semibold">FAITH</Text>
        </View>
      );
    case "faith-studio-signature":
    default:
      return (
        <Image
          source={dark ? logoDark : logoLight}
          style={{ height, aspectRatio: dark ? 682 / 274 : 120 / 38 }}
          contentFit="contain"
          accessibilityLabel="Loc'd In with Faith"
        />
      );
  }
}
