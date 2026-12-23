import AsyncStorage from "@react-native-async-storage/async-storage";
import { type ReactNode, useEffect, useState } from "react";
import { type LayoutChangeEvent, Platform, Pressable, Text as RNText, type TextStyle, View } from "react-native";
import Svg, { Circle, Ellipse, Line, Path, Rect } from "react-native-svg";

import { Chips } from "@/components/admin";
import { Text } from "@/components/ui/Text";
import {
  CARD_DESIGNS,
  CARD_FACTS,
  CARD_FAMILIES,
  type CardDesign,
  type CardFamilyFilter,
  type CardShortlist,
  EMPTY_SHORTLIST,
  type FacePalette,
  MINI_LOGOS,
  type MiniLogoId,
  parseShortlist,
  SHORTLIST_STORAGE_KEY,
  toggleIn,
} from "@/lib/card-chooser";
import { useThemeColors } from "@/lib/theme";

const FONT = {
  serif: "Cormorant-SemiBold",
  serifItalic: "Cormorant-SemiBoldItalic",
  sans: "DMSans-Regular",
  sansMed: "DMSans-Medium",
  sansSemi: "DMSans-SemiBold",
  sansBold: "DMSans-Bold",
} as const;

const LIFE_SIZE_W = 336;
const CARD_RATIO = 2 / 3.5;
const CARD_SHADOW = Platform.OS === "web"
  ? ({ boxShadow: "0 1px 0 rgba(255,255,255,0.6) inset, 0 10px 24px -10px rgba(18,8,13,0.28), 0 2px 6px rgba(18,8,13,0.12)" } as object)
  : { shadowColor: "#12080D", shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 };

function spaceKey(fn: () => void) {
  return Platform.OS === "web"
    ? ({ onKeyDown: (e: { key?: string; preventDefault?: () => void }) => { if (e.key === " " || e.key === "Enter") { e.preventDefault?.(); fn(); } } } as object)
    : {};
}

const QR_MATRIX = [
  "111111101011011111111","100000100100010000001","101110101110110111001",
  "101110100011010111001","101110101001010111001","100000100110010000001",
  "111111101010111111111","000000001101000000000","110101101010110010110",
  "001010010111001101001","101101101101010110110","010010000010101001001",
  "101110110101011011010","000000001011000100101","111111101100101011010",
  "100000100110110100101","101110101001001110110","101110101110101001001",
  "101110100011011101010","100000101101000010101","111111101010111011011",
];

function QrBadge({ size, fg, bg }: { size: number; fg: string; bg: string }) {
  const vb = QR_MATRIX.length + 4;
  return (
    <View testID="card-qr-preview" accessible accessibilityLabel="Provisional QR preview linking to locdinwithfaith.oilgateai.com" style={{ width: size, height: size, borderRadius: 6, overflow: "hidden", backgroundColor: bg, borderWidth: 1, borderColor: "rgba(18,8,13,0.12)" }}>
      <Svg width={size} height={size} viewBox={"0 0 " + vb + " " + vb}>
        <Rect x={0} y={0} width={vb} height={vb} fill={bg} />
        {QR_MATRIX.map((row, r) => row.split("").map((cell, c) => (cell === "1" ? <Rect key={r + "-" + c} x={c + 2} y={r + 2} width={1} height={1} fill={fg} /> : null)))}
      </Svg>
    </View>
  );
}

export function MiniLogo({ id, color, size }: { id: MiniLogoId; color: string; size: number }) {
  switch (id) {
    case "sparkle": return <Svg width={size} height={size} viewBox="0 0 24 24"><Path fill={color} d="M12 1.5c.8 6.4 3.1 8.7 9.5 9.5-6.4.8-8.7 3.1-9.5 9.5-.8-6.4-3.1-8.7-9.5-9.5 6.4-.8 8.7-3.1 9.5-9.5z" /></Svg>;
    case "heart": return <Svg width={size} height={size} viewBox="0 0 24 24"><Path fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" d="M12 20.2C7.2 16.4 3.5 13 3.5 8.8A4.6 4.6 0 0 1 8 4.2c1.8 0 3.2 1 4 2.4.8-1.4 2.2-2.4 4-2.4a4.6 4.6 0 0 1 4.5 4.6c0 4.2-3.7 7.6-8.5 11.4z" /></Svg>;
    case "bow": return <Svg width={size * 1.5} height={size} viewBox="0 0 48 32"><Path fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" d="M24 14C18.5 5.5 6.5 1.5 3.2 6.7.6 10.9 4.8 18 24 15.7zM24 14c5.5-8.5 17.5-12.5 20.8-7.3 2.6 4.2-1.6 11.3-20.8 9z" /><Path fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" d="M22.4 16.4 16 29M25.6 16.4 32 29" /><Ellipse cx="24" cy="14.8" rx="3" ry="2.8" fill={color} /></Svg>;
    case "loc": return <Svg width={size} height={size} viewBox="0 0 28 28"><Path fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" d="M9 3c4 3 4 7 0 10.5s-4 7.5 0 11M19 3c-4 3-4 7 0 10.5s4 7.5 0 11M14 2.5v23" /></Svg>;
    case "f-ring": return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: Math.max(1, size / 16), borderColor: color, alignItems: "center", justifyContent: "center" }}><RNText style={{ fontFamily: FONT.serifItalic, fontSize: size * 0.62, lineHeight: size * 0.7, color, marginTop: size * 0.02 }}>F</RNText></View>;
    case "diamond": return <Svg width={size} height={size} viewBox="0 0 24 24"><Path fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" d="M12 2.2 21.8 12 12 21.8 2.2 12z" /><Path fill={color} d="M12 8.2 15.8 12 12 15.8 8.2 12z" /></Svg>;
    case "crown": return <Svg width={size * 1.45} height={size} viewBox="0 0 29 20"><Path fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" d="M3 16 5 5.5l6 4.8L14.5 3l3.5 7.3 6-4.8 2 10.5z" /><Line x1="4" y1="18.6" x2="25" y2="18.6" stroke={color} strokeWidth={1.6} strokeLinecap="round" /></Svg>;
    case "beads": return <Svg width={size * 1.6} height={size} viewBox="0 0 32 20"><Circle cx="6" cy="10" r="3.6" fill={color} /><Circle cx="16" cy="10" r="3.6" fill="none" stroke={color} strokeWidth={1.7} /><Circle cx="26" cy="10" r="3.6" fill={color} /></Svg>;
    default: return null;
  }
}

function T({ children, font, size, color, ls = 0, align, lines = 1, style }: { children: ReactNode; font: string; size: number; color: string; ls?: number; align?: TextStyle["textAlign"]; lines?: number; style?: TextStyle }) {
  return <RNText numberOfLines={lines} ellipsizeMode="tail" style={[{ fontFamily: font, fontSize: size, lineHeight: size * 1.18, color, letterSpacing: ls, textAlign: align }, style]}>{children}</RNText>;
}

function Caps({ children, u, size, color, align = "center" }: { children: ReactNode; u: number; size: number; color: string; align?: TextStyle["textAlign"] }) {
  return <T font={FONT.sansSemi} size={size * u} color={color} ls={size * u * 0.14} align={align}>{children}</T>;
}

function Wordmark({ design, pal, u, size, align = "center" }: { design: CardDesign; pal: FacePalette; u: number; size: number; align?: "center" | "left" | "right" }) {
  const s = size * u;
  const alignItems = align === "center" ? "center" : align === "left" ? "flex-start" : "flex-end";
  return (
    <View style={{ alignItems }} accessible accessibilityLabel={CARD_FACTS.name}>
      {design.type === "sans" ? <T font={FONT.sansBold} size={s * 0.72} color={pal.ink} ls={s * 0.16} align={align}>{CARD_FACTS.wordTop}</T> : <T font={FONT.serif} size={s} color={pal.ink} ls={s * 0.08} align={align}>{CARD_FACTS.wordTop}</T>}
      <T font={FONT.serifItalic} size={s * 1.05} color={pal.accent} align={align} style={{ marginTop: -s * 0.16 }}>{CARD_FACTS.wordBottom}</T>
    </View>
  );
}

function Face({ pal, w, label, testID, children }: { pal: FacePalette; w: number; label: string; testID?: string; children: ReactNode }) {
  return (
    <View testID={testID} accessible accessibilityLabel={label} style={[{ width: w, height: Math.round(w * CARD_RATIO), borderRadius: 10, overflow: "hidden", backgroundColor: pal.paper, borderWidth: 1, borderColor: "rgba(18,8,13,0.12)" }, CARD_SHADOW]}>
      {children}
    </View>
  );
}
function FrontFace({ design, logo, w }: { design: CardDesign; logo: MiniLogoId; w: number }) {
  const u = w / 336;
  const pal = design.frontPalette;
  const hasLogo = logo !== "none";
  const ownerLine = CARD_FACTS.owner + " \u00B7 " + CARD_FACTS.role;
  const fill = { flex: 1, padding: 20 * u } as const;
  let body: ReactNode;
  switch (design.front) {
    case "left-stack":
      body = (<View style={[fill, { justifyContent: "space-between" }]}><View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}><Caps u={u} size={7.8} color={pal.muted} align="left">{CARD_FACTS.area.toUpperCase()}</Caps>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={18 * u} /> : null}</View><Wordmark design={design} pal={pal} u={u} size={27} align="left" /><T font={FONT.sans} size={9.5 * u} color={pal.muted}>{ownerLine}</T></View>);
      break;
    case "frame":
      body = (<View style={{ flex: 1, padding: 12 * u }}><View style={{ flex: 1, borderWidth: 1, borderColor: pal.accent, borderRadius: 4, alignItems: "center", justifyContent: "center", gap: 6 * u, padding: 10 * u }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={16 * u} /> : null}<Wordmark design={design} pal={pal} u={u} size={24} /><Caps u={u} size={7.2} color={pal.muted}>{ownerLine.toUpperCase()}</Caps></View></View>);
      break;
    case "band":
      body = (<View style={{ flex: 1 }}><View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6 * u, paddingHorizontal: 18 * u }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={16 * u} /> : null}<Wordmark design={design} pal={pal} u={u} size={25} /></View><View style={{ backgroundColor: pal.accent, paddingVertical: 8 * u, paddingHorizontal: 14 * u, alignItems: "center" }}><Caps u={u} size={7.2} color={pal.paper}>{CARD_FACTS.serviceLine.toUpperCase()}</Caps></View></View>);
      break;
    case "split":
      body = (<View style={{ flex: 1, flexDirection: "row" }}><View style={{ width: "36%", backgroundColor: pal.accent, alignItems: "center", justifyContent: "center" }}>{hasLogo ? <MiniLogo id={logo} color={pal.paper} size={28 * u} /> : <T font={FONT.serifItalic} size={46 * u} color={pal.paper}>F</T>}</View><View style={{ flex: 1, padding: 18 * u, justifyContent: "center", gap: 6 * u }}><Wordmark design={design} pal={pal} u={u} size={21} align="left" /><T font={FONT.sans} size={9.2 * u} color={pal.muted}>{ownerLine}</T></View></View>);
      break;
    case "big-initial":
      body = (<View style={[fill, { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }]}><T font={FONT.serifItalic} size={98 * u} color={pal.accent} style={{ lineHeight: 104 * u }}>F</T><View style={{ flex: 1, alignItems: "flex-end", justifyContent: "center", gap: 6 * u, paddingLeft: 8 * u }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={16 * u} /> : null}<Wordmark design={design} pal={pal} u={u} size={20} align="right" /><T font={FONT.sans} size={8.8 * u} color={pal.muted} align="right">{CARD_FACTS.area}</T></View></View>);
      break;
    case "corner":
      body = (<View style={[fill, { justifyContent: "space-between" }]}><View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={18 * u} /> : <View />}<Caps u={u} size={7.2} color={pal.muted}>{CARD_FACTS.area.toUpperCase()}</Caps></View><View style={{ gap: 4 * u }}><Wordmark design={design} pal={pal} u={u} size={22} align="left" /><T font={FONT.sans} size={9.2 * u} color={pal.muted}>{ownerLine}</T></View></View>);
      break;
    case "pill":
      body = (<View style={[fill, { alignItems: "center", justifyContent: "center", gap: 6 * u }]}><View style={{ backgroundColor: pal.ink, borderRadius: 999, paddingHorizontal: 18 * u, paddingVertical: 6 * u, flexDirection: "row", alignItems: "center", gap: 8 * u }}>{hasLogo ? <MiniLogo id={logo} color={pal.paper} size={14 * u} /> : null}<T font={FONT.sansBold} size={13 * u} color={pal.paper} ls={1.6 * u}>{CARD_FACTS.wordTop}</T></View><T font={FONT.serifItalic} size={31 * u} color={pal.accent}>{CARD_FACTS.wordBottom}</T><T font={FONT.sans} size={9.2 * u} color={pal.muted}>{ownerLine}</T></View>);
      break;
    case "arch":
      body = (<View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 14 * u }}><View style={{ width: "86%", height: "100%", borderTopLeftRadius: 999, borderTopRightRadius: 999, borderWidth: 1, borderColor: pal.accent, alignItems: "center", justifyContent: "center", gap: 5 * u, paddingTop: 8 * u }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={16 * u} /> : null}<Wordmark design={design} pal={pal} u={u} size={21} /><Caps u={u} size={7} color={pal.muted}>{CARD_FACTS.area.toUpperCase()}</Caps></View></View>);
      break;
    case "ticket":
      body = (<View style={{ flex: 1, flexDirection: "row" }}><View style={{ flex: 1, padding: 18 * u, justifyContent: "center", gap: 6 * u }}><Wordmark design={design} pal={pal} u={u} size={22} align="left" /><T font={FONT.sans} size={9.2 * u} color={pal.muted}>{ownerLine}</T></View><View style={{ width: 66 * u, borderLeftWidth: 1.5, borderStyle: "dashed", borderLeftColor: pal.accent, alignItems: "center", justifyContent: "center", gap: 4 * u }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={16 * u} /> : null}<Caps u={u} size={7.2} color={pal.ink}>PHX</Caps><Caps u={u} size={6.4} color={pal.muted}>LOCS</Caps></View></View>);
      break;
    default:
      body = (<View style={[fill, { alignItems: "center", justifyContent: "center", gap: 6 * u }]}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={18 * u} /> : null}<Wordmark design={design} pal={pal} u={u} size={27} /><T font={FONT.sans} size={9.2 * u} color={pal.muted}>{ownerLine}</T></View>);
  }
  return <Face testID="card-front-face" pal={pal} w={w} label={design.name + " front"}>{body}</Face>;
}

function BackFace({ design, logo, w, qrOn }: { design: CardDesign; logo: MiniLogoId; w: number; qrOn: boolean }) {
  const u = w / 336;
  const pal = design.backPalette;
  const hasLogo = logo !== "none";
  const qrSize = Math.round(58 * u);
  const qrNode = qrOn ? (
    <View style={{ alignItems: "center", gap: 3 * u, justifyContent: "center" }}>
      <QrBadge size={qrSize} fg="#12080D" bg="#FFFFFF" />
      <T font={FONT.sansSemi} size={6.8 * u} color={pal.muted} align="center">Scan to Book</T>
    </View>
  ) : null;
  let body: ReactNode;
  switch (design.back) {
    case "centered":
      body = (<View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 18 * u, paddingVertical: 14 * u, gap: 10 * u }}><View style={{ flex: 1, alignItems: qrOn ? "flex-start" : "center", justifyContent: "center", gap: 3 * u }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={14 * u} /> : null}<T font={FONT.serifItalic} size={19 * u} color={pal.ink} align={qrOn ? "left" : "center"}>{CARD_FACTS.owner}</T><Caps u={u} size={7.2} color={pal.accent} align={qrOn ? "left" : "center"}>{CARD_FACTS.area.toUpperCase()}</Caps><View style={{ height: 3 * u }} /><T font={FONT.sansSemi} size={10.2 * u} color={pal.ink}>{CARD_FACTS.phone}</T><T font={FONT.sans} size={9.2 * u} color={pal.ink}>{CARD_FACTS.instagram}</T><T font={FONT.sans} size={8.6 * u} color={pal.muted}>{CARD_FACTS.website}</T></View>{qrNode}</View>);
      break;
    case "appointment":
      body = (<View style={{ flex: 1, paddingHorizontal: 18 * u, paddingVertical: 14 * u, justifyContent: "space-between" }}><View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 * u }}><View style={{ flex: 1, gap: 6 * u }}><Caps u={u} size={8} color={pal.accent} align="left">NEXT APPOINTMENT</Caps><View style={{ borderBottomWidth: 1, borderBottomColor: pal.muted, paddingBottom: 3 * u }}><T font={FONT.sans} size={8.5 * u} color={pal.muted}>Date / Time</T></View><View style={{ borderBottomWidth: 1, borderBottomColor: pal.muted, paddingBottom: 3 * u }}><T font={FONT.sans} size={8.5 * u} color={pal.muted}>Service</T></View></View>{qrNode}</View><View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 * u }}><T font={FONT.sansSemi} size={9 * u} color={pal.ink}>{CARD_FACTS.phone}</T><T font={FONT.sans} size={8.4 * u} color={pal.muted}>{CARD_FACTS.instagram}</T></View></View>);
      break;
    case "services":
      body = (<View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 18 * u, paddingVertical: 14 * u, gap: 10 * u }}><View style={{ flex: 1, justifyContent: "center", gap: 3.5 * u }}><Caps u={u} size={7.6} color={pal.accent} align="left">LOC SERVICES</Caps>{CARD_FACTS.services.map((svc) => (<T key={svc} font={FONT.sansMed} size={9.5 * u} color={pal.ink}>{"\u2022  " + svc}</T>))}<View style={{ height: 2 * u }} /><T font={FONT.sansSemi} size={9 * u} color={pal.ink}>{CARD_FACTS.phone + " \u00B7 " + CARD_FACTS.instagram}</T><T font={FONT.sans} size={8.2 * u} color={pal.muted}>{CARD_FACTS.area}</T></View>{qrNode}</View>);
      break;
    case "columns":
      body = (<View style={{ flex: 1, paddingHorizontal: 18 * u, paddingVertical: 14 * u, justifyContent: "space-between" }}><View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 * u }}><View style={{ flex: 1 }}><T font={FONT.serifItalic} size={18 * u} color={pal.ink}>{CARD_FACTS.owner}</T><Caps u={u} size={7} color={pal.accent} align="left">{CARD_FACTS.role.toUpperCase()}</Caps></View>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={14 * u} /> : null}</View><View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 10 * u }}><View style={{ flex: 1, gap: 2 * u }}><T font={FONT.sansSemi} size={9.8 * u} color={pal.ink}>{CARD_FACTS.phone}</T><T font={FONT.sans} size={8.9 * u} color={pal.ink}>{CARD_FACTS.instagram}</T><T font={FONT.sans} size={8.4 * u} color={pal.muted}>{CARD_FACTS.website}</T><T font={FONT.sans} size={8.2 * u} color={pal.muted}>{CARD_FACTS.area}</T></View>{qrNode}</View></View>);
      break;
    case "book-cta":
      body = (<View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 18 * u, paddingVertical: 14 * u, gap: 10 * u }}><View style={{ flex: 1, alignItems: qrOn ? "flex-start" : "center", justifyContent: "center", gap: 3 * u }}><T font={FONT.serifItalic} size={23 * u} color={pal.accent}>Book Online</T><T font={FONT.sansSemi} size={10 * u} color={pal.ink}>{CARD_FACTS.website}</T><T font={FONT.sans} size={9 * u} color={pal.ink}>{CARD_FACTS.phone + " \u00B7 " + CARD_FACTS.instagram}</T><Caps u={u} size={7} color={pal.muted} align={qrOn ? "left" : "center"}>{CARD_FACTS.area.toUpperCase()}</Caps></View>{qrNode}</View>);
      break;
    default:
      body = (<View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 18 * u, paddingVertical: 14 * u, gap: 10 * u }}><View style={{ flex: 1, justifyContent: "center", gap: 2.5 * u }}><T font={FONT.serifItalic} size={18.5 * u} color={pal.ink}>{CARD_FACTS.owner}</T><Caps u={u} size={7} color={pal.accent} align="left">{CARD_FACTS.name.toUpperCase()}</Caps><View style={{ height: 3 * u }} /><T font={FONT.sansSemi} size={9.8 * u} color={pal.ink}>{CARD_FACTS.phone}</T><T font={FONT.sans} size={8.9 * u} color={pal.ink}>{CARD_FACTS.instagram}</T><T font={FONT.sans} size={8.4 * u} color={pal.muted}>{CARD_FACTS.website}</T><T font={FONT.sans} size={8.2 * u} color={pal.muted}>{CARD_FACTS.area}</T></View>{qrNode}</View>);
  }
  return <Face testID="card-back-face" pal={pal} w={w} label={design.name + " back"}>{body}</Face>;
}
function PillBtn({ label, active, onPress, testID, disabled = false }: { label: string; active?: boolean; onPress: () => void; testID?: string; disabled?: boolean }) {
  const colors = useThemeColors();
  return (
    <Pressable testID={testID} accessibilityRole="button" aria-pressed={active} disabled={disabled} onPress={onPress} {...spaceKey(onPress)} style={{ minHeight: 38, borderRadius: 999, paddingHorizontal: 13, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: active ? colors.primary : colors.foreground + "2E", backgroundColor: active ? colors.primary : colors.background, opacity: disabled ? 0.42 : 1 }} className="active:opacity-75">
      <Text className="font-body-semibold text-[12px]" style={{ color: active ? colors.primaryForeground : colors.foreground }}>{label}</Text>
    </Pressable>
  );
}

function StepButton({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const colors = useThemeColors();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} {...spaceKey(onPress)} style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.foreground + "28", backgroundColor: colors.background, alignItems: "center", justifyContent: "center" }} className="active:opacity-70">
      <Text className="font-body-bold text-[15px]" style={{ color: colors.foreground }}>{label === "Prev" ? "\u2039" : "\u203A"}</Text>
    </Pressable>
  );
}

function FavHeart({ on, label, onToggle, testID }: { on: boolean; label: string; onToggle: () => void; testID: string }) {
  const colors = useThemeColors();
  return (
    <Pressable testID={testID} accessibilityRole="checkbox" aria-checked={on} accessibilityLabel={label} onPress={onToggle} {...spaceKey(onToggle)} style={{ minHeight: 32, borderRadius: 999, paddingHorizontal: 9, flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderColor: on ? colors.primary : colors.foreground + "28", backgroundColor: on ? colors.primary + "16" : colors.background }} className="active:opacity-75">
      <Svg width={12} height={12} viewBox="0 0 24 24"><Path fill={on ? colors.primary : "none"} stroke={on ? colors.primary : colors.mutedForeground} strokeWidth={2} strokeLinejoin="round" d="M12 20.5C7 16.6 3.5 13.1 3.5 8.8A4.7 4.7 0 0 1 8.2 4.1c1.8 0 3.1 1 3.8 2.2.7-1.2 2-2.2 3.8-2.2a4.7 4.7 0 0 1 4.7 4.7c0 4.3-3.5 7.8-8.5 11.7z" /></Svg>
      <Text className="font-body-semibold text-[11px]" style={{ color: on ? colors.primary : colors.foreground }}>{on ? "Saved" : "Save"}</Text>
    </Pressable>
  );
}

export function CardLogoChooser({ activeLogoKey }: { activeLogoKey?: string }) {
  const colors = useThemeColors();
  const [family, setFamily] = useState<CardFamilyFilter>("All");
  const [previewLogo, setPreviewLogo] = useState<MiniLogoId>("none");
  const [shortlist, setShortlist] = useState<CardShortlist>(EMPTY_SHORTLIST);
  const [frontIdx, setFrontIdx] = useState(0);
  const [backIdx, setBackIdx] = useState(0);
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [stageWidth, setStageWidth] = useState(0);

  const linked = shortlist.linked !== false;
  const qrOn = shortlist.qrOn !== false;
  const frontFavs = shortlist.frontFavorites ?? shortlist.cards ?? [];
  const backFavs = shortlist.backFavorites ?? shortlist.cards ?? [];

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(SHORTLIST_STORAGE_KEY).then((raw) => live && setShortlist(parseShortlist(raw))).catch(() => undefined);
    return () => { live = false; };
  }, []);

  function update(next: CardShortlist) {
    setShortlist(next);
    AsyncStorage.setItem(SHORTLIST_STORAGE_KEY, JSON.stringify(next)).catch(() => undefined);
  }

  const pool = family === "All" ? CARD_DESIGNS : CARD_DESIGNS.filter((c) => c.family === family);
  const frontPool = onlyFavs && frontFavs.length ? pool.filter((c) => frontFavs.includes(c.id)) : pool;
  const backPool = onlyFavs && backFavs.length ? pool.filter((c) => backFavs.includes(c.id)) : pool;
  const safeFrontPool = frontPool.length ? frontPool : pool;
  const safeBackPool = backPool.length ? backPool : pool;

  const activeFront = safeFrontPool[frontIdx % safeFrontPool.length];
  const activeBack = safeBackPool[(linked ? frontIdx : backIdx) % safeBackPool.length];

  const stepFront = (delta: number) => {
    const next = (frontIdx + delta + safeFrontPool.length) % safeFrontPool.length;
    setFrontIdx(next);
    if (linked) setBackIdx(next % safeBackPool.length);
  };
  const stepBack = (delta: number) => {
    const next = (backIdx + delta + safeBackPool.length) % safeBackPool.length;
    setBackIdx(next);
    if (linked) setFrontIdx(next % safeFrontPool.length);
  };
  const toggleLinked = () => {
    const nextLinked = !linked;
    if (nextLinked) setBackIdx(frontIdx % safeBackPool.length);
    update({ ...shortlist, linked: nextLinked });
  };
  const toggleQr = () => update({ ...shortlist, qrOn: !qrOn });
  const toggleFrontFav = () => {
    const next = toggleIn(frontFavs, activeFront.id);
    update({ ...shortlist, frontFavorites: next, cards: linked ? next : shortlist.cards });
  };
  const toggleBackFav = () => {
    const next = toggleIn(backFavs, activeBack.id);
    update({ ...shortlist, backFavorites: next, cards: linked ? next : shortlist.cards });
  };

  const innerW = Math.max(0, stageWidth - 24);
  const sideBySide = innerW >= 700;
  const cardW = stageWidth ? Math.min(LIFE_SIZE_W, sideBySide ? Math.floor((innerW - 20) / 2) : innerW) : Math.min(LIFE_SIZE_W, 326);
  const totalFavs = new Set([...frontFavs, ...backFavs]).size;

  return (
    <View nativeID="card-logo-options" testID="card-logo-options" className="gap-item rounded-card border-hairline border-foreground/15 bg-card p-inset">
      <View className="gap-[3px]">
        <Text className="font-body-semibold text-[11px] uppercase tracking-[1px] text-muted-foreground">
          Business Card Studio {"\u00B7"} Life-Size 3.5&quot; {"\u00D7"} 2&quot;
        </Text>
        <Text accessibilityRole="header" className="font-display text-[24px] leading-[28px] text-card-foreground">Business Cards &amp; Minimal Logos</Text>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">
          {CARD_DESIGNS.length} Faith card designs {activeLogoKey ? "\u00B7 Active logo: " + activeLogoKey + " " : ""}{"\u00B7"} Mix and match any Front &amp; Back. Saved on this device only.
        </Text>
      </View>

      <View className="flex-row flex-wrap items-center gap-[8px]">
        <PillBtn testID="toggle-linked" label={linked ? "Linked: On" : "Linked: Off"} active={linked} onPress={toggleLinked} />
        <PillBtn testID="toggle-qr" label={qrOn ? "QR On" : "QR Off"} active={qrOn} onPress={toggleQr} />
        <PillBtn testID="toggle-favs" label={"Favorites (" + totalFavs + ")"} active={onlyFavs} onPress={() => setOnlyFavs((v) => !v)} disabled={totalFavs === 0 && !onlyFavs} />
        <PillBtn testID="clear-favs" label="Clear" disabled={totalFavs === 0} onPress={() => { setOnlyFavs(false); update({ ...EMPTY_SHORTLIST, linked, qrOn }); }} />
      </View>

      <Chips label="Filter card styles" options={CARD_FAMILIES.map((f) => ({ label: f, value: f }))} value={family} onChange={(v) => { setFamily(v as CardFamilyFilter); setFrontIdx(0); setBackIdx(0); }} />

      <View testID="card-stage" onLayout={(e: LayoutChangeEvent) => setStageWidth(e.nativeEvent.layout.width)} style={{ borderRadius: 16, borderWidth: 1, borderColor: colors.foreground + "18", backgroundColor: colors.background, padding: 12, gap: 18, flexDirection: sideBySide ? "row" : "column", justifyContent: "center", alignItems: "center" }}>
        <View style={{ alignItems: "center", gap: 8 }}>
          <View style={{ width: cardW, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flex: 1, gap: 1 }}>
              <Text testID="label-front" className="font-body-bold text-[10px] uppercase tracking-[1.4px] text-muted-foreground">FRONT</Text>
              <Text numberOfLines={1} className="font-body-semibold text-[13px] text-foreground">{activeFront.name}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <FavHeart testID="fav-front" on={frontFavs.includes(activeFront.id)} label={"Favorite front " + activeFront.name} onToggle={toggleFrontFav} />
              <StepButton testID="front-prev" label="Prev" onPress={() => stepFront(-1)} />
              <Text className="font-body-medium text-[11px] text-muted-foreground" style={{ minWidth: 32, textAlign: "center" }}>{(frontIdx % safeFrontPool.length) + 1}/{safeFrontPool.length}</Text>
              <StepButton testID="front-next" label="Next" onPress={() => stepFront(1)} />
            </View>
          </View>
          <FrontFace design={activeFront} logo={previewLogo} w={cardW} />
        </View>

        <View style={{ alignItems: "center", gap: 8 }}>
          <View style={{ width: cardW, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flex: 1, gap: 1 }}>
              <Text testID="label-back" className="font-body-bold text-[10px] uppercase tracking-[1.4px] text-muted-foreground">BACK</Text>
              <Text numberOfLines={1} className="font-body-semibold text-[13px] text-foreground">{activeBack.name}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <FavHeart testID="fav-back" on={backFavs.includes(activeBack.id)} label={"Favorite back " + activeBack.name} onToggle={toggleBackFav} />
              <StepButton testID="back-prev" label="Prev" onPress={() => stepBack(-1)} />
              <Text className="font-body-medium text-[11px] text-muted-foreground" style={{ minWidth: 32, textAlign: "center" }}>{((linked ? frontIdx : backIdx) % safeBackPool.length) + 1}/{safeBackPool.length}</Text>
              <StepButton testID="back-next" label="Next" onPress={() => stepBack(1)} />
            </View>
          </View>
          <BackFace design={activeBack} logo={previewLogo} w={cardW} qrOn={qrOn} />
        </View>
      </View>

      <View className="gap-stack">
        <Text accessibilityRole="header" className="font-body-semibold text-[14px] text-card-foreground">Optional Minimalist Mark Preview</Text>
        <View className="flex-row flex-wrap gap-[8px]">
          {MINI_LOGOS.map((l) => {
            const on = previewLogo === l.id;
            return (
              <Pressable key={l.id} testID={"logo-preview-" + l.id} accessibilityRole="radio" aria-checked={on} onPress={() => setPreviewLogo(l.id)} {...spaceKey(() => setPreviewLogo(l.id))} style={{ minHeight: 38, borderRadius: 999, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 6, borderWidth: on ? 1.5 : 1, borderColor: on ? colors.primary : colors.foreground + "22", backgroundColor: on ? colors.primary + "14" : colors.background }}>
                {l.id !== "none" ? <MiniLogo id={l.id} color={on ? colors.primary : colors.foreground} size={14} /> : null}
                <Text className="font-body-semibold text-[12px]" style={{ color: on ? colors.primary : colors.foreground }}>{l.name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <Text className="text-[11px] leading-[16px] text-muted-foreground">
        {CARD_FACTS.name} {"\u00B7"} {CARD_FACTS.owner} {"\u00B7"} {CARD_FACTS.phone} {"\u00B7"} {CARD_FACTS.instagram} {"\u00B7"} {CARD_FACTS.area} {"\u00B7"} {CARD_FACTS.website}. Street address stays hidden pending confirmAddress.
      </Text>
    </View>
  );
}
