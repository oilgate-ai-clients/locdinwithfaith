import AsyncStorage from "@react-native-async-storage/async-storage";
import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from "react";
import { type LayoutChangeEvent, Platform, Pressable, ScrollView, Text as RNText, type TextStyle, View } from "react-native";
import Svg, { Circle, Ellipse, Line, Path, Rect } from "react-native-svg";

import { Chips } from "@/components/admin";
import { Text } from "@/components/ui/Text";
import {
  CARD_DESIGNS,
  CARD_FACTS,
  type CardDesign,
  type CardFilterKey,
  type CardShortlist,
  EMPTY_SHORTLIST,
  type FacePalette,
  filterCardsForGrid,
  filterCardsForSide,
  getCardFilterCounts,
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
  const showQr = qrOn && design.qr;
  const qrSize = Math.round(58 * u);
  const qrNode = showQr ? (
    <View style={{ alignItems: "center", gap: 3 * u, justifyContent: "center" }}>
      <QrBadge size={qrSize} fg="#12080D" bg="#FFFFFF" />
      <T font={FONT.sansSemi} size={6.8 * u} color={pal.muted} align="center">Scan to Book</T>
    </View>
  ) : null;
  let body: ReactNode;
  switch (design.back) {
    case "centered":
      body = (<View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 18 * u, paddingVertical: 14 * u, gap: 10 * u }}><View style={{ flex: 1, alignItems: showQr ? "flex-start" : "center", justifyContent: "center", gap: 3 * u }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={14 * u} /> : null}<T font={FONT.serifItalic} size={19 * u} color={pal.ink} align={showQr ? "left" : "center"}>{CARD_FACTS.owner}</T><Caps u={u} size={7.2} color={pal.accent} align={showQr ? "left" : "center"}>{CARD_FACTS.area.toUpperCase()}</Caps><View style={{ height: 3 * u }} /><T font={FONT.sansSemi} size={10.2 * u} color={pal.ink}>{CARD_FACTS.phone}</T><T font={FONT.sans} size={9.2 * u} color={pal.ink}>{CARD_FACTS.instagram}</T><T font={FONT.sans} size={8.6 * u} color={pal.muted}>{CARD_FACTS.website}</T></View>{qrNode}</View>);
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
      body = (<View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 18 * u, paddingVertical: 14 * u, gap: 10 * u }}><View style={{ flex: 1, alignItems: showQr ? "flex-start" : "center", justifyContent: "center", gap: 3 * u }}><T font={FONT.serifItalic} size={23 * u} color={pal.accent}>Book Online</T><T font={FONT.sansSemi} size={10 * u} color={pal.ink}>{CARD_FACTS.website}</T><T font={FONT.sans} size={9 * u} color={pal.ink}>{CARD_FACTS.phone + " \u00B7 " + CARD_FACTS.instagram}</T><Caps u={u} size={7} color={pal.muted} align={showQr ? "left" : "center"}>{CARD_FACTS.area.toUpperCase()}</Caps></View>{qrNode}</View>);
      break;
    default:
      body = (<View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 18 * u, paddingVertical: 14 * u, gap: 10 * u }}><View style={{ flex: 1, justifyContent: "center", gap: 2.5 * u }}><T font={FONT.serifItalic} size={18.5 * u} color={pal.ink}>{CARD_FACTS.owner}</T><Caps u={u} size={7} color={pal.accent} align="left">{CARD_FACTS.name.toUpperCase()}</Caps><View style={{ height: 3 * u }} /><T font={FONT.sansSemi} size={9.8 * u} color={pal.ink}>{CARD_FACTS.phone}</T><T font={FONT.sans} size={8.9 * u} color={pal.ink}>{CARD_FACTS.instagram}</T><T font={FONT.sans} size={8.4 * u} color={pal.muted}>{CARD_FACTS.website}</T><T font={FONT.sans} size={8.2 * u} color={pal.muted}>{CARD_FACTS.area}</T></View>{qrNode}</View>);
  }
  return <Face testID="card-back-face" pal={pal} w={w} label={design.name + " back"}>{body}</Face>;
}
const MT = {
  bg: "#f3efe9",
  surface: "#fbfaf8",
  track: "#e6dfd4",
  line: "#d2c9bc",
  ink: "#111110",
  muted: "#4e4841",
  starOn: "#b8842a",
  ok: "#3a6147",
} as const;

type FilterKey = CardFilterKey;
type ViewMode = "slider" | "grid";

function StarIcon({ on }: { on: boolean }) {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24">
      <Path
        d="M12 2.8l2.8 5.7 6.3.9-4.5 4.4 1.1 6.2L12 17l-5.7 3 1.1-6.2-4.5-4.4 6.3-.9z"
        fill={on ? MT.starOn : "none"}
        stroke={on ? MT.starOn : "#5a534a"}
        strokeWidth={1.7}
      />
    </Svg>
  );
}

function ChainIcon({ color }: { color: string }) {
  return (
    <Svg width={11} height={11} viewBox="0 0 16 16">
      <Path
        d="M6.5 9.5l3-3M5 7l-1.5 1.5a2.8 2.8 0 004 4L9 11M11 9l1.5-1.5a2.8 2.8 0 00-4-4L7 5"
        fill="none"
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function SliderIcon({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 18 18">
      <Rect x={4} y={3} width={10} height={12} rx={1.8} fill="none" stroke={color} strokeWidth={1.6} />
      <Path d="M1.5 5v8M16.5 5v8" stroke={color} strokeWidth={1.5} strokeLinecap="round" />
    </Svg>
  );
}

function GridIcon({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 18 18">
      <Rect x={2} y={2} width={6} height={6} rx={1.3} fill="none" stroke={color} strokeWidth={1.6} />
      <Rect x={10} y={2} width={6} height={6} rx={1.3} fill="none" stroke={color} strokeWidth={1.6} />
      <Rect x={2} y={10} width={6} height={6} rx={1.3} fill="none" stroke={color} strokeWidth={1.6} />
      <Rect x={10} y={10} width={6} height={6} rx={1.3} fill="none" stroke={color} strokeWidth={1.6} />
    </Svg>
  );
}

export function CardLogoChooser({ activeLogoKey }: { activeLogoKey?: string }) {
  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("slider");
  const [previewLogo, setPreviewLogo] = useState<MiniLogoId>("none");
  const [shortlist, setShortlist] = useState<CardShortlist>(EMPTY_SHORTLIST);
  const [frontIdx, setFrontIdx] = useState(0);
  const [backIdx, setBackIdx] = useState(0);
  const [pickedFront, setPickedFront] = useState<string>("");
  const [pickedBack, setPickedBack] = useState<string>("");
  const [syncMsg, setSyncMsg] = useState<string>("");
  const [stageWidth, setStageWidth] = useState(393);
  const frontScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const backScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const linked = shortlist.linked !== false;
  const qrOn = shortlist.qrOn === true;
  const frontFavs = shortlist.frontFavorites ?? shortlist.cards ?? [];
  const backFavs = shortlist.backFavorites ?? shortlist.cards ?? [];

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(SHORTLIST_STORAGE_KEY).then((raw) => {
      if (!live) return;
      const parsed = parseShortlist(raw);
      setShortlist(parsed);
      setPickedFront(parsed.pickedFront);
      setPickedBack(parsed.pickedBack);
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  function update(next: CardShortlist) {
    setShortlist(next);
    setSyncMsg("Saved locally");
    AsyncStorage.setItem(SHORTLIST_STORAGE_KEY, JSON.stringify(next)).catch(() => undefined);
  }

  const fList = filterCardsForSide(CARD_DESIGNS, activeFilter, { favorites: frontFavs, pickedId: pickedFront });
  const bList = filterCardsForSide(CARD_DESIGNS, activeFilter, { favorites: backFavs, pickedId: pickedBack });
  const gList = filterCardsForGrid(CARD_DESIGNS, activeFilter, {
    frontFavorites: frontFavs,
    backFavorites: backFavs,
    pickedFront,
    pickedBack,
  });

  const safeFIdx = fList.length ? Math.min(frontIdx, fList.length - 1) : 0;
  const safeBIdx = bList.length ? Math.min(backIdx, bList.length - 1) : 0;
  const fCur = fList[safeFIdx] ?? null;
  const bCur = bList[safeBIdx] ?? null;
  const isPicked = Boolean(fCur && bCur && pickedFront === fCur.d.id && pickedBack === bCur.d.id);

  const slideW = Math.min(LIFE_SIZE_W, Math.max(260, stageWidth - 40));
  const snapStep = slideW + 10;

  const scrollFrontTo = (idx: number) => {
    setFrontIdx(idx);
    frontScrollRef.current?.scrollTo({ x: idx * snapStep, animated: true });
  };
  const scrollBackTo = (idx: number) => {
    setBackIdx(idx);
    backScrollRef.current?.scrollTo({ x: idx * snapStep, animated: true });
  };

  const go = (delta: number) => {
    if (!fList.length || !bList.length) return;
    const nf = Math.max(0, Math.min(fList.length - 1, safeFIdx + delta));
    scrollFrontTo(nf);
    if (linked) {
      const nb = Math.max(0, Math.min(bList.length - 1, safeBIdx + delta));
      scrollBackTo(nb);
    }
  };

  const togglePick = () => {
    if (!fCur || !bCur) return;
    if (isPicked) {
      setPickedFront("");
      setPickedBack("");
      update({ ...shortlist, cards: [], pickedFront: "", pickedBack: "" });
    } else {
      setPickedFront(fCur.d.id);
      setPickedBack(bCur.d.id);
      update({ ...shortlist, cards: [fCur.d.id], pickedFront: fCur.d.id, pickedBack: bCur.d.id });
    }
  };

  const toggleFrontFav = (id: string) => {
    const next = toggleIn(frontFavs, id);
    update({ ...shortlist, frontFavorites: next });
  };
  const toggleBackFav = (id: string) => {
    const next = toggleIn(backFavs, id);
    update({ ...shortlist, backFavorites: next });
  };

  const navLabel = fCur && bCur
    ? (fCur.d.id === bCur.d.id
      ? `${String(fCur.i + 1).padStart(2, "0")} / ${CARD_DESIGNS.length}`
      : `F${String(fCur.i + 1).padStart(2, "0")} + B${String(bCur.i + 1).padStart(2, "0")}`)
    : "—";
  const pickLabel = isPicked ? "✓ Picked" : (fCur && bCur && fCur.d.id !== bCur.d.id ? "Pick Pair" : "Pick Card");
  const filterCounts = getCardFilterCounts(CARD_DESIGNS, {
    frontFavorites: frontFavs,
    backFavorites: backFavs,
    pickedFront,
    pickedBack,
  });
  const gridW = Math.max(120, Math.floor((stageWidth - 34) / 2) - 14);
  return (
    <View nativeID="card-logo-options" testID="card-logo-options" onLayout={(e: LayoutChangeEvent) => setStageWidth(e.nativeEvent.layout.width || 393)} style={{ width: "100%", maxWidth: 520, alignSelf: "center", backgroundColor: MT.bg, borderWidth: 1, borderColor: MT.line, borderRadius: 18, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6, paddingHorizontal: 12, paddingVertical: 5, minHeight: 48, borderBottomWidth: 1, borderBottomColor: "rgba(210,201,188,0.55)" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {([["all", "All", filterCounts.all], ["saved", "Saved", filterCounts.saved], ["qr", "QR", filterCounts.qr], ["decided", "Decided", filterCounts.decided]] as Array<[FilterKey, string, number]>).map(([k, lbl, n]) => {
            const on = activeFilter === k;
            return (
              <Pressable key={k} testID={`filter-${k}`} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} onPress={() => { setActiveFilter(k); setFrontIdx(0); setBackIdx(0); frontScrollRef.current?.scrollTo({ x: 0, animated: false }); backScrollRef.current?.scrollTo({ x: 0, animated: false }); }} style={{ minHeight: 44, minWidth: 44, paddingVertical: 2, alignItems: "center", justifyContent: "center", borderBottomWidth: on ? 2 : 0, borderBottomColor: MT.ink }}>
                <Text style={{ fontSize: 11.5, fontWeight: on ? "700" : "500", color: on ? MT.ink : MT.muted }}>{lbl}<Text style={{ fontSize: 10, opacity: 0.75, color: on ? MT.ink : MT.muted }}> {n}</Text></Text>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: "#e4ddd1", padding: 2, borderRadius: 10 }}>
          <Pressable testID="mode-slider" accessibilityRole="button" accessibilityLabel="Slider view" accessibilityState={{ selected: viewMode === "slider" }} aria-selected={viewMode === "slider"} onPress={() => setViewMode("slider")} style={{ minWidth: 44, minHeight: 44, borderRadius: 8, backgroundColor: viewMode === "slider" ? MT.ink : "transparent", alignItems: "center", justifyContent: "center" }}><SliderIcon color={viewMode === "slider" ? "#fff" : MT.muted} /></Pressable>
          <Pressable testID="mode-grid" accessibilityRole="button" accessibilityLabel="Grid view" accessibilityState={{ selected: viewMode === "grid" }} aria-selected={viewMode === "grid"} onPress={() => setViewMode("grid")} style={{ minWidth: 44, minHeight: 44, borderRadius: 8, backgroundColor: viewMode === "grid" ? MT.ink : "transparent", alignItems: "center", justifyContent: "center" }}><GridIcon color={viewMode === "grid" ? "#fff" : MT.muted} /></Pressable>
        </View>
      </View>

      {!fList.length && !bList.length ? (
        <View style={{ padding: 32, alignItems: "center" }}><Text style={{ fontSize: 13, color: MT.muted }}>No cards match this filter yet.</Text></View>
      ) : viewMode === "slider" ? (
        <View style={{ paddingTop: 8, paddingBottom: 6, gap: 3 }}>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 14, height: 14 }}>
            <Text testID="label-front" style={{ fontSize: 9, fontWeight: "700", letterSpacing: 1, textTransform: "uppercase", color: "#3c3731" }}>FRONT</Text>
          </View>
          <ScrollView ref={frontScrollRef} horizontal showsHorizontalScrollIndicator={false} snapToInterval={snapStep} decelerationRate="fast" contentContainerStyle={{ paddingHorizontal: Math.max(12, (stageWidth - slideW) / 2), gap: 10, paddingVertical: 6 }} onMomentumScrollEnd={(e) => { const idx = Math.max(0, Math.min(fList.length - 1, Math.round(e.nativeEvent.contentOffset.x / snapStep))); setFrontIdx(idx); if (linked && fList[idx]) { const m = bList.findIndex((x) => x.d.id === fList[idx].d.id); if (m >= 0) scrollBackTo(m); } }}>
            {fList.map(({ d, i }, idx) => {
              const on = frontFavs.includes(d.id);
              const active = idx === safeFIdx;
              return (
                <View key={`f-${d.id}`} style={{ width: slideW, gap: 2, opacity: active ? 1 : 0.62, transform: [{ scale: active ? 1 : 0.94 }] }}>
                  <FrontFace design={d} logo={previewLogo} w={slideW} />
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2, minHeight: 44 }}>
                    <Text numberOfLines={1} style={{ flex: 1, fontSize: 11, fontWeight: "600", color: MT.ink }}><Text style={{ color: MT.muted, fontWeight: "600" }}>{String(i + 1).padStart(2, "0")} </Text>{d.name}</Text>
                    <Pressable testID={`fav-front-${d.id}`} accessibilityRole="button" accessibilityLabel={on ? `Remove front star for ${d.name}` : `Save front star for ${d.name}`} accessibilityState={{ selected: on }} aria-selected={on} onPress={() => toggleFrontFav(d.id)} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}><StarIcon on={on} /></Pressable>
                  </View>
                </View>
              );
            })}
          </ScrollView>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, marginVertical: 2, minHeight: 44 }}>
            <View style={{ flex: 1 }} />
            <Pressable testID="toggle-linked" accessibilityRole="button" accessibilityState={{ selected: linked }} aria-selected={linked} onPress={() => { const next = !linked; if (next && fCur) { const m = bList.findIndex((x) => x.d.id === fCur.d.id); if (m >= 0) scrollBackTo(m); } update({ ...shortlist, linked: next }); }} style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: linked ? MT.ink : "#c9bfb1", backgroundColor: linked ? MT.ink : MT.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 }}>
              <ChainIcon color={linked ? "#fff" : MT.ink} />
              <Text style={{ fontSize: 10, fontWeight: "600", color: linked ? "#fff" : MT.ink }}>{linked ? "Linked" : "Mix"}</Text>
            </Pressable>
            <View style={{ flex: 1, alignItems: "flex-end" }}>
              <Text testID="label-back" style={{ fontSize: 9, fontWeight: "700", letterSpacing: 1, textTransform: "uppercase", color: "#3c3731" }}>BACK</Text>
            </View>
          </View>

          <ScrollView ref={backScrollRef} horizontal showsHorizontalScrollIndicator={false} snapToInterval={snapStep} decelerationRate="fast" contentContainerStyle={{ paddingHorizontal: Math.max(12, (stageWidth - slideW) / 2), gap: 10, paddingVertical: 6 }} onMomentumScrollEnd={(e) => { const idx = Math.max(0, Math.min(bList.length - 1, Math.round(e.nativeEvent.contentOffset.x / snapStep))); setBackIdx(idx); if (linked && bList[idx]) { const m = fList.findIndex((x) => x.d.id === bList[idx].d.id); if (m >= 0) scrollFrontTo(m); } }}>
            {bList.map(({ d, i }, idx) => {
              const on = backFavs.includes(d.id);
              const active = idx === safeBIdx;
              return (
                <View key={`b-${d.id}`} style={{ width: slideW, gap: 2, opacity: active ? 1 : 0.62, transform: [{ scale: active ? 1 : 0.94 }] }}>
                  <BackFace design={d} logo={previewLogo} w={slideW} qrOn={qrOn} />
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2, minHeight: 44 }}>
                    <Text numberOfLines={1} style={{ flex: 1, fontSize: 11, fontWeight: "600", color: MT.ink }}><Text style={{ color: MT.muted, fontWeight: "600" }}>{String(i + 1).padStart(2, "0")} </Text>{d.name}</Text>
                    <Pressable testID={`fav-back-${d.id}`} accessibilityRole="button" accessibilityLabel={on ? `Remove back star for ${d.name}` : `Save back star for ${d.name}`} accessibilityState={{ selected: on }} aria-selected={on} onPress={() => toggleBackFav(d.id)} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}><StarIcon on={on} /></Pressable>
                  </View>
                </View>
              );
            })}
          </ScrollView>
          <View style={{ marginHorizontal: 8, marginTop: 4, marginBottom: 4, padding: 10, gap: 7, borderRadius: 18, backgroundColor: "#f7f3ec", borderWidth: 1, borderColor: MT.line }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, minHeight: 44 }}>
              <Pressable testID="pick-btn" accessibilityRole="button" accessibilityState={{ selected: isPicked, disabled: !(fCur && bCur) }} aria-selected={isPicked} disabled={!(fCur && bCur)} onPress={togglePick} style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: isPicked ? MT.ink : "#c9bfb1", backgroundColor: isPicked ? MT.ink : "#fff", alignItems: "center", justifyContent: "center" }}>
                <Text style={{ fontSize: 11, fontWeight: "700", color: isPicked ? "#fff" : MT.ink }}>{pickLabel}</Text>
              </Pressable>
              <Text style={{ flex: 1, fontSize: 10.5, color: MT.muted, marginLeft: 4 }}>{syncMsg || (activeLogoKey ? `Logo: ${activeLogoKey}` : "")}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Pressable testID="front-prev" accessibilityRole="button" accessibilityLabel="Previous" onPress={() => go(-1)} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 16, fontWeight: "600", color: MT.ink }}>‹</Text></Pressable>
                <Text style={{ fontSize: 11.5, fontWeight: "600", color: MT.ink }}>{navLabel}</Text>
                <Pressable testID="front-next" accessibilityRole="button" accessibilityLabel="Next" onPress={() => go(1)} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 16, fontWeight: "600", color: MT.ink }}>›</Text></Pressable>
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ width: 54, fontSize: 10, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase", color: "#3c3731" }}>Mark</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 3, padding: 2 }} style={{ flex: 1, backgroundColor: MT.track, borderRadius: 12, borderWidth: 1, borderColor: "#cfc6b8" }}>
                {MINI_LOGOS.map((l) => {
                  const on = previewLogo === l.id;
                  return (
                    <Pressable key={l.id} testID={`logo-preview-${l.id}`} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} onPress={() => setPreviewLogo(l.id)} style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 8, borderRadius: 9, backgroundColor: on ? MT.ink : "transparent", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 }}>
                      {l.id !== "none" ? <MiniLogo id={l.id} color={on ? "#fff" : "#3a352f"} size={12} /> : null}
                      <Text style={{ fontSize: 10.5, fontWeight: "600", color: on ? "#fff" : "#3a352f" }}>{l.name}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ width: 54, fontSize: 10, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase", color: "#3c3731" }}>QR Code</Text>
              <View style={{ flexDirection: "row", width: 128, backgroundColor: MT.track, borderRadius: 12, borderWidth: 1, borderColor: "#cfc6b8", padding: 2, gap: 2 }}>
                <Pressable testID="qr-off" accessibilityRole="button" accessibilityState={{ selected: !qrOn }} aria-selected={!qrOn} onPress={() => update({ ...shortlist, qrOn: false })} style={{ flex: 1, minHeight: 44, minWidth: 44, borderRadius: 9, backgroundColor: !qrOn ? MT.ink : "transparent", alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 11, fontWeight: "600", color: !qrOn ? "#fff" : "#3a352f" }}>Off</Text></Pressable>
                <Pressable testID="qr-on" accessibilityRole="button" accessibilityState={{ selected: qrOn }} aria-selected={qrOn} onPress={() => update({ ...shortlist, qrOn: true })} style={{ flex: 1, minHeight: 44, minWidth: 44, borderRadius: 9, backgroundColor: qrOn ? MT.ink : "transparent", alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 11, fontWeight: "600", color: qrOn ? "#fff" : "#3a352f" }}>On</Text></Pressable>
              </View>
            </View>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 10 }}>
          {gList.map(({ d, i }) => {
            const frontOn = frontFavs.includes(d.id);
            const backOn = backFavs.includes(d.id);
            const showBackOnly = activeFilter === "saved" && !frontOn && backOn;
            const on = showBackOnly ? backOn : frontOn;
            return (
              <View key={`g-${d.id}`} style={{ width: gridW + 14, backgroundColor: MT.surface, borderWidth: 1, borderColor: MT.line, borderRadius: 14, padding: 7, gap: 6 }}>
                {showBackOnly ? (
                  <BackFace design={d} logo={previewLogo} w={gridW} qrOn={qrOn} />
                ) : (
                  <FrontFace design={d} logo={previewLogo} w={gridW} />
                )}
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4, minHeight: 44 }}>
                  <Text numberOfLines={1} style={{ flex: 1, fontSize: 11, fontWeight: "600", color: MT.ink }}>{String(i + 1).padStart(2, "0")} {d.name}</Text>
                  <Pressable testID={`fav-grid-${d.id}`} accessibilityRole="button" accessibilityLabel={on ? `Remove grid star for ${d.name}` : `Save grid star for ${d.name}`} accessibilityState={{ selected: on }} aria-selected={on} onPress={() => (showBackOnly ? toggleBackFav(d.id) : toggleFrontFav(d.id))} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}><StarIcon on={on} /></Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}