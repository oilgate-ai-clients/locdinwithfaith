import AsyncStorage from "@react-native-async-storage/async-storage";
import { type ReactNode, useEffect, useState } from "react";
import { type LayoutChangeEvent, Platform, Pressable, Text as RNText, type TextStyle, View } from "react-native";
import Svg, { Circle, Ellipse, Line, Path } from "react-native-svg";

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
  serifSoft: "Cormorant-MediumItalic",
  sans: "DMSans-Regular",
  sansMed: "DMSans-Medium",
  sansSemi: "DMSans-SemiBold",
  sansBold: "DMSans-Bold",
} as const;

/* ---------------- Minimal logo marks ---------------- */

export function MiniLogo({ id, color, size }: { id: MiniLogoId; color: string; size: number }) {
  switch (id) {
    case "sparkle":
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path fill={color} d="M12 1.5c.8 6.4 3.1 8.7 9.5 9.5-6.4.8-8.7 3.1-9.5 9.5-.8-6.4-3.1-8.7-9.5-9.5 6.4-.8 8.7-3.1 9.5-9.5z" />
        </Svg>
      );
    case "heart":
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" d="M12 20.2C7.2 16.4 3.5 13 3.5 8.8A4.6 4.6 0 0 1 8 4.2c1.8 0 3.2 1 4 2.4.8-1.4 2.2-2.4 4-2.4a4.6 4.6 0 0 1 4.5 4.6c0 4.2-3.7 7.6-8.5 11.4z" />
        </Svg>
      );
    case "bow":
      return (
        <Svg width={size * 1.5} height={size} viewBox="0 0 48 32">
          <Path fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" d="M24 14C18.5 5.5 6.5 1.5 3.2 6.7.6 10.9 4.8 18 24 15.7zM24 14c5.5-8.5 17.5-12.5 20.8-7.3 2.6 4.2-1.6 11.3-20.8 9z" />
          <Path fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" d="M22.4 16.4 16 29M25.6 16.4 32 29" />
          <Ellipse cx="24" cy="14.8" rx="3" ry="2.8" fill={color} />
        </Svg>
      );
    case "loc":
      return (
        <Svg width={size} height={size} viewBox="0 0 28 28">
          <Path fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" d="M9 3c4 3 4 7 0 10.5s-4 7.5 0 11M19 3c-4 3-4 7 0 10.5s4 7.5 0 11M14 2.5v23" />
        </Svg>
      );
    case "f-ring":
      return (
        <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: Math.max(1, size / 16), borderColor: color, alignItems: "center", justifyContent: "center" }}>
          <RNText style={{ fontFamily: FONT.serifItalic, fontSize: size * 0.62, lineHeight: size * 0.7, color, marginTop: size * 0.02 }}>F</RNText>
        </View>
      );
    case "diamond":
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" d="M12 2.2 21.8 12 12 21.8 2.2 12z" />
          <Path fill={color} d="M12 8.2 15.8 12 12 15.8 8.2 12z" />
        </Svg>
      );
    case "crown":
      return (
        <Svg width={size * 1.45} height={size} viewBox="0 0 29 20">
          <Path fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" d="M3 16 5 5.5l6 4.8L14.5 3l3.5 7.3 6-4.8 2 10.5z" />
          <Line x1="4" y1="18.6" x2="25" y2="18.6" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
        </Svg>
      );
    case "beads":
      return (
        <Svg width={size * 1.6} height={size} viewBox="0 0 32 20">
          <Circle cx="6" cy="10" r="3.6" fill={color} />
          <Circle cx="16" cy="10" r="3.6" fill="none" stroke={color} strokeWidth={1.7} />
          <Circle cx="26" cy="10" r="3.6" fill={color} />
        </Svg>
      );
    default:
      return null;
  }
}

/* ---------------- Card faces ---------------- */

function T({ children, font, size, color, ls = 0, align, lines = 1, style }: { children: ReactNode; font: string; size: number; color: string; ls?: number; align?: TextStyle["textAlign"]; lines?: number; style?: TextStyle }) {
  return (
    <RNText numberOfLines={lines} style={[{ fontFamily: font, fontSize: size, lineHeight: size * 1.18, color, letterSpacing: ls, textAlign: align }, style]}>
      {children}
    </RNText>
  );
}

function Wordmark({ design, pal, u, size, align = "center" }: { design: CardDesign; pal: FacePalette; u: number; size: number; align?: "center" | "left" | "right" }) {
  const s = size * u;
  const alignItems = align === "center" ? "center" : align === "left" ? "flex-start" : "flex-end";
  return (
    <View style={{ alignItems }} accessible accessibilityLabel={CARD_FACTS.name}>
      {design.type === "sans" ? (
        <T font={FONT.sansBold} size={s * 0.72} color={pal.ink} ls={s * 0.2} align={align}>{CARD_FACTS.wordTop}</T>
      ) : (
        <T font={FONT.serif} size={s} color={pal.ink} ls={s * 0.1} align={align}>{CARD_FACTS.wordTop}</T>
      )}
      <T font={FONT.serifItalic} size={s * 1.08} color={pal.accent} align={align} style={{ marginTop: -s * 0.18 }}>{CARD_FACTS.wordBottom}</T>
    </View>
  );
}

function Caps({ children, u, size, color, align = "center", ls = 1.6, lines = 1 }: { children: ReactNode; u: number; size: number; color: string; align?: TextStyle["textAlign"]; ls?: number; lines?: number }) {
  return <T font={FONT.sansSemi} size={size * u} color={color} ls={ls * u} align={align} lines={lines}>{children}</T>;
}

/** RN-web only activates role="button" with Space; checkboxes and radios also need it for keyboard users. */
function spaceKey(action: () => void): object {
  if (Platform.OS !== "web") return {};
  return {
    onKeyDown: (e: { nativeEvent: { key: string }; preventDefault: () => void }) => {
      if (e.nativeEvent.key === " " || e.nativeEvent.key === "Spacebar") {
        e.preventDefault();
        action();
      }
    },
  };
}

function Face({ children, pal, w, label }: { children: ReactNode; pal: FacePalette; w: number; label: string }) {
  const h = w / 1.75;
  return (
    <View
      accessibilityLabel={label}
      style={[
        { width: w, height: h, backgroundColor: pal.paper, borderRadius: w * 0.018, overflow: "hidden", borderWidth: 1, borderColor: "rgba(18,8,13,0.12)" },
        Platform.OS === "web" ? ({ boxShadow: "0 1px 2px rgba(18,8,13,0.10), 0 6px 18px rgba(18,8,13,0.10)" } as object) : null,
      ]}
    >
      {children}
    </View>
  );
}

function FrontFace({ design, logo, w }: { design: CardDesign; logo: MiniLogoId; w: number }) {
  const u = w / 350;
  const pal = design.frontPalette;
  const hasLogo = logo !== "none";
  const fill = { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 } as const;
  let body: ReactNode;

  switch (design.front) {
    case "center-script":
      body = (
        <View style={[fill, { alignItems: "center", justifyContent: "center", gap: 8 * u }]}>
          {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={20 * u} /> : null}
          <Wordmark design={design} pal={pal} u={u} size={27} />
          <View style={{ position: "absolute", bottom: 16 * u, left: 0, right: 0 }}>
            <Caps u={u} size={9} color={pal.muted}>{CARD_FACTS.serviceLine}</Caps>
          </View>
        </View>
      );
      break;
    case "left-stack":
      body = (
        <View style={[fill, { padding: 26 * u, justifyContent: "space-between" }]}>
          <View style={{ height: 22 * u, justifyContent: "center" }}>{hasLogo ? <MiniLogo id={logo} color={pal.accent} size={20 * u} /> : null}</View>
          <View style={{ gap: 6 * u }}>
            <Wordmark design={design} pal={pal} u={u} size={29} align="left" />
            <View style={{ width: 34 * u, height: Math.max(1, 1.6 * u), backgroundColor: pal.accent }} />
            <Caps u={u} size={8.5} color={pal.muted} align="left">{`${CARD_FACTS.area} · ${CARD_FACTS.role}`}</Caps>
          </View>
        </View>
      );
      break;
    case "frame":
      body = (
        <View style={fill}>
          <View style={{ position: "absolute", left: 11 * u, top: 11 * u, right: 11 * u, bottom: 11 * u, borderWidth: Math.max(1, 1.1 * u), borderColor: pal.accent }} />
          <View style={{ position: "absolute", left: 15 * u, top: 15 * u, right: 15 * u, bottom: 15 * u, borderWidth: 0.6, borderColor: pal.accent, opacity: 0.55 }} />
          <View style={[fill, { alignItems: "center", justifyContent: "center", gap: 5 * u }]}>
            {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={17 * u} /> : null}
            <Wordmark design={design} pal={pal} u={u} size={24} />
            <T font={FONT.serifSoft} size={12 * u} color={pal.muted}>{CARD_FACTS.tagline}</T>
          </View>
        </View>
      );
      break;
    case "band":
      body = (
        <View style={fill}>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6 * u, paddingTop: 6 * u }}>
            {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={18 * u} /> : null}
            <Wordmark design={design} pal={pal} u={u} size={25} />
          </View>
          <View style={{ height: 44 * u, backgroundColor: pal.accent, alignItems: "center", justifyContent: "center" }}>
            <Caps u={u} size={9} color={pal.paper} ls={1.6}>{`${CARD_FACTS.tagline.replace(".", "").toUpperCase()} · ${CARD_FACTS.area.toUpperCase()}`}</Caps>
          </View>
        </View>
      );
      break;
    case "split":
      body = (
        <View style={[fill, { flexDirection: "row" }]}>
          <View style={{ width: "40%", backgroundColor: pal.accent, alignItems: "center", justifyContent: "center", gap: 8 * u, padding: 12 * u }}>
            {hasLogo ? <MiniLogo id={logo} color={pal.paper} size={28 * u} /> : null}
            <T font={FONT.serifSoft} size={13 * u} color={pal.paper} align="center" lines={2}>{CARD_FACTS.tagline}</T>
          </View>
          <View style={{ flex: 1, justifyContent: "center", paddingHorizontal: 18 * u, gap: 7 * u }}>
            <Wordmark design={design} pal={pal} u={u} size={22} align="left" />
            <Caps u={u} size={8.5} color={pal.muted} align="left" ls={1.1} lines={2}>{CARD_FACTS.serviceLine}</Caps>
          </View>
        </View>
      );
      break;
    case "big-initial":
      body = (
        <View style={fill}>
          <RNText
            accessibilityElementsHidden
            importantForAccessibility="no"
            style={{ position: "absolute", left: 8 * u, top: -62 * u, fontFamily: FONT.serifItalic, fontSize: 250 * u, lineHeight: 300 * u, color: pal.accent, opacity: 0.9 }}
          >
            F
          </RNText>
          {hasLogo ? <View style={{ position: "absolute", top: 18 * u, right: 20 * u }}><MiniLogo id={logo} color={pal.accent} size={18 * u} /></View> : null}
          <View style={{ position: "absolute", right: 22 * u, bottom: 22 * u, alignItems: "flex-end", gap: 3 * u }}>
            <Wordmark design={design} pal={pal} u={u} size={19} align="right" />
            <Caps u={u} size={8.5} color={pal.muted} align="right">{`${CARD_FACTS.role} · ${CARD_FACTS.area}`}</Caps>
          </View>
        </View>
      );
      break;
    case "corner":
      body = (
        <View style={fill}>
          {hasLogo ? <View style={{ position: "absolute", top: 20 * u, right: 22 * u }}><MiniLogo id={logo} color={pal.accent} size={16 * u} /></View> : null}
          <View style={{ position: "absolute", left: 24 * u, bottom: 22 * u, gap: 4 * u }}>
            <Wordmark design={design} pal={pal} u={u} size={18} align="left" />
            <Caps u={u} size={8.5} color={pal.muted} align="left">{CARD_FACTS.area}</Caps>
          </View>
        </View>
      );
      break;
    case "pill":
      body = (
        <View style={[fill, { alignItems: "center", justifyContent: "center", gap: 4 * u }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 * u }}>
            {hasLogo ? <MiniLogo id={logo} color={pal.ink} size={17 * u} /> : null}
            <View style={{ backgroundColor: pal.ink, borderRadius: 40 * u, paddingHorizontal: 18 * u, paddingVertical: 6 * u }}>
              <T font={design.type === "sans" ? FONT.sansBold : FONT.serif} size={(design.type === "sans" ? 14 : 18) * u} color={pal.paper} ls={(design.type === "sans" ? 3.4 : 2) * u}>{CARD_FACTS.wordTop}</T>
            </View>
          </View>
          <T font={FONT.serifItalic} size={31 * u} color={pal.accent}>{CARD_FACTS.wordBottom}</T>
          <View style={{ position: "absolute", bottom: 15 * u, left: 0, right: 0 }}>
            <Caps u={u} size={9} color={pal.muted}>{CARD_FACTS.serviceLine}</Caps>
          </View>
        </View>
      );
      break;
    case "arch":
      body = (
        <View style={fill}>
          <View style={{ position: "absolute", left: 0, top: 0 }}>
            <Svg width={w} height={w / 1.75} viewBox="0 0 350 200">
              <Path fill="none" stroke={pal.accent} strokeWidth={1.3} d="M96 178V92a79 72 0 0 1 158 0v86" />
              <Path fill="none" stroke={pal.accent} strokeWidth={0.6} opacity={0.6} d="M102 178V93a73 66 0 0 1 146 0v85" />
            </Svg>
          </View>
          <View style={[fill, { alignItems: "center", justifyContent: "center", gap: 6 * u, paddingTop: 22 * u }]}>
            {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={16 * u} /> : null}
            <Wordmark design={design} pal={pal} u={u} size={21} />
            <Caps u={u} size={8.5} color={pal.muted}>{CARD_FACTS.area}</Caps>
          </View>
        </View>
      );
      break;
    case "ticket":
      body = (
        <View style={[fill, { flexDirection: "row" }]}>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6 * u, paddingHorizontal: 12 * u }}>
            <Wordmark design={design} pal={pal} u={u} size={23} />
            <T font={FONT.serifSoft} size={11.5 * u} color={pal.muted}>{CARD_FACTS.tagline}</T>
          </View>
          <View style={{ width: 0, borderLeftWidth: Math.max(1, 1.2 * u), borderStyle: "dashed", borderColor: pal.ink, opacity: 0.45, marginVertical: 12 * u }} />
          <View style={{ width: "28%", backgroundColor: design.frontPalette.paper === "#FFFFFF" ? design.frontPalette.accent : pal.ink, alignItems: "center", justifyContent: "center", gap: 8 * u }}>
            {hasLogo ? <MiniLogo id={logo} color={pal.paper} size={20 * u} /> : null}
            <Caps u={u} size={9} color={pal.paper} ls={2}>CENTRAL</Caps>
            <Caps u={u} size={9} color={pal.paper} ls={2}>PHOENIX</Caps>
          </View>
        </View>
      );
      break;
  }

  return <Face pal={pal} w={w} label={`${design.name} front`}>{body}</Face>;
}

function ContactRow({ label, value, pal, u, size = 12 }: { label: string; value: string; pal: FacePalette; u: number; size?: number }) {
  return (
    <View style={{ gap: 1 * u }}>
      <Caps u={u} size={8.5} color={pal.muted} align="left" ls={1.2}>{label}</Caps>
      <T font={FONT.sansMed} size={size * u} color={pal.ink}>{value}</T>
    </View>
  );
}

function BackFace({ design, logo, w }: { design: CardDesign; logo: MiniLogoId; w: number }) {
  const u = w / 350;
  const pal = design.backPalette;
  const hasLogo = logo !== "none";
  const fill = { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 } as const;
  let body: ReactNode;

  switch (design.back) {
    case "contact-list":
      body = (
        <View style={[fill, { padding: 22 * u, gap: 10 * u }]}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <T font={FONT.serifItalic} size={17 * u} color={pal.accent}>{CARD_FACTS.name}</T>
            {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={14 * u} /> : null}
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 10 * u }}>
            <View style={{ width: "50%" }}><ContactRow label="CALL" value={CARD_FACTS.phone} pal={pal} u={u} /></View>
            <View style={{ width: "50%" }}><ContactRow label="INSTAGRAM" value={CARD_FACTS.instagram} pal={pal} u={u} size={12} /></View>
            <View style={{ width: "100%" }}><ContactRow label="BOOK ONLINE" value={CARD_FACTS.website} pal={pal} u={u} /></View>
            <View style={{ width: "100%" }}><ContactRow label="AREA" value={`${CARD_FACTS.area} · studio or mobile`} pal={pal} u={u} size={11.5} /></View>
          </View>
        </View>
      );
      break;
    case "centered":
      body = (
        <View style={[fill, { alignItems: "center", justifyContent: "center", gap: 5 * u }]}>
          {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={15 * u} /> : null}
          <T font={FONT.serifItalic} size={19 * u} color={pal.accent}>{CARD_FACTS.name}</T>
          <View style={{ width: 24 * u, height: 1, backgroundColor: pal.accent, opacity: 0.6, marginVertical: 2 * u }} />
          <T font={FONT.sansBold} size={13 * u} color={pal.ink} ls={0.6 * u}>{CARD_FACTS.phone}</T>
          <T font={FONT.sansMed} size={11.5 * u} color={pal.ink}>{CARD_FACTS.instagram}</T>
          <T font={FONT.sans} size={11 * u} color={pal.ink}>{CARD_FACTS.website}</T>
          <View style={{ marginTop: 3 * u }}><Caps u={u} size={8.5} color={pal.muted}>{CARD_FACTS.area}</Caps></View>
        </View>
      );
      break;
    case "appointment":
      body = (
        <View style={[fill, { paddingHorizontal: 24 * u, paddingVertical: 18 * u, justifyContent: "space-between" }]}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Caps u={u} size={9} color={pal.accent} align="left" ls={2.2}>YOUR NEXT APPOINTMENT</Caps>
            {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={13 * u} /> : null}
          </View>
          <View style={{ gap: 9 * u }}>
            {["Date", "Time", "Service"].map((label) => (
              <View key={label} style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 * u }}>
                <T font={FONT.serifSoft} size={11 * u} color={pal.muted} style={{ width: 42 * u }}>{label}</T>
                <View style={{ flex: 1, height: 1, backgroundColor: pal.ink, opacity: 0.4, marginBottom: 3 * u }} />
              </View>
            ))}
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <T font={FONT.sansSemi} size={10.5 * u} color={pal.ink}>{CARD_FACTS.phone}</T>
            <T font={FONT.sansMed} size={10.5 * u} color={pal.ink}>{CARD_FACTS.instagram}</T>
          </View>
        </View>
      );
      break;
    case "services":
      body = (
        <View style={[fill, { paddingHorizontal: 22 * u, paddingVertical: 18 * u, gap: 8 * u }]}>
          <View style={{ flex: 1, flexDirection: "row", gap: 16 * u }}>
            <View style={{ flex: 1, gap: 2 * u, justifyContent: "center" }}>
              <Caps u={u} size={8.5} color={pal.accent} align="left" ls={1.8}>SERVICES</Caps>
              {CARD_FACTS.services.map((s) => (
                <T key={s} font={FONT.serif} size={14 * u} color={pal.ink}>{s}</T>
              ))}
            </View>
            <View style={{ width: 1, backgroundColor: pal.accent, opacity: 0.35 }} />
            <View style={{ flex: 1, gap: 7 * u, justifyContent: "center" }}>
              {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={14 * u} /> : null}
              <ContactRow label="CALL" value={CARD_FACTS.phone} pal={pal} u={u} />
              <ContactRow label="INSTAGRAM" value={CARD_FACTS.instagram} pal={pal} u={u} size={11.5} />
            </View>
          </View>
          <View style={{ borderTopWidth: 1, borderColor: `${pal.accent}55`, paddingTop: 6 * u }}>
            <T font={FONT.sansSemi} size={11 * u} color={pal.ink} align="center">{`Book online · ${CARD_FACTS.website}`}</T>
          </View>
        </View>
      );
      break;
    case "columns":
      body = (
        <View style={[fill, { paddingHorizontal: 22 * u, paddingVertical: 18 * u, gap: 8 * u }]}>
          <View style={{ flex: 1, flexDirection: "row", gap: 14 * u }}>
            <View style={{ flex: 1, justifyContent: "space-between" }}>
              <View style={{ gap: 3 * u }}>
                {hasLogo ? <View style={{ marginBottom: 2 * u }}><MiniLogo id={logo} color={pal.accent} size={15 * u} /></View> : null}
                <T font={FONT.serifItalic} size={17 * u} color={pal.accent} lines={2}>{CARD_FACTS.name}</T>
              </View>
              <T font={FONT.serifSoft} size={11.5 * u} color={pal.muted} lines={2}>{CARD_FACTS.visitLine}</T>
            </View>
            <View style={{ flex: 1, justifyContent: "center", gap: 6 * u }}>
              <ContactRow label="CALL" value={CARD_FACTS.phone} pal={pal} u={u} />
              <ContactRow label="INSTAGRAM" value={CARD_FACTS.instagram} pal={pal} u={u} size={11.5} />
              <ContactRow label="AREA" value={CARD_FACTS.area} pal={pal} u={u} size={11.5} />
            </View>
          </View>
          <View style={{ borderTopWidth: 1, borderColor: `${pal.accent}55`, paddingTop: 6 * u }}>
            <T font={FONT.sansSemi} size={11 * u} color={pal.ink} align="center">{`Book online · ${CARD_FACTS.website}`}</T>
          </View>
        </View>
      );
      break;
    case "book-cta":
      body = (
        <View style={[fill, { alignItems: "center", justifyContent: "center", gap: 4 * u }]}>
          {hasLogo ? <MiniLogo id={logo} color={pal.accent} size={15 * u} /> : null}
          <T font={FONT.serifItalic} size={32 * u} color={pal.accent}>Book online</T>
          <T font={FONT.sansSemi} size={12 * u} color={pal.ink}>{CARD_FACTS.website}</T>
          <T font={FONT.sans} size={10.5 * u} color={pal.ink}>{`or call ${CARD_FACTS.phone} · ${CARD_FACTS.instagram}`}</T>
          <View style={{ position: "absolute", bottom: 15 * u, left: 0, right: 0 }}>
            <Caps u={u} size={8.5} color={pal.muted}>{`${CARD_FACTS.name.toUpperCase()} · ${CARD_FACTS.area.toUpperCase()}`}</Caps>
          </View>
        </View>
      );
      break;
  }

  return <Face pal={pal} w={w} label={`${design.name} back`}>{body}</Face>;
}

/* ---------------- Chooser ---------------- */

function Pill({ label, tone }: { label: string; tone: "neutral" | "primary" }) {
  const colors = useThemeColors();
  return (
    <View style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: tone === "primary" ? colors.primary : `${colors.foreground}12` }}>
      <Text className="font-body-bold text-[11px]" style={{ color: tone === "primary" ? colors.primaryForeground : colors.mutedForeground }}>{label}</Text>
    </View>
  );
}

function StarToggle({ on, label, onToggle, testID }: { on: boolean; label: string; onToggle: () => void; testID?: string }) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      aria-checked={on}
      accessibilityLabel={label}
      onPress={onToggle}
      {...spaceKey(onToggle)}
      style={{ minHeight: 44, minWidth: 44, borderRadius: 999, borderWidth: 1, borderColor: on ? colors.primary : `${colors.foreground}33`, backgroundColor: on ? `${colors.primary}14` : "transparent", paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}
      className="active:opacity-70"
    >
      <Svg width={15} height={15} viewBox="0 0 24 24">
        <Path fill={on ? colors.primary : "none"} stroke={on ? colors.primary : colors.mutedForeground} strokeWidth={1.8} strokeLinejoin="round" d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" />
      </Svg>
      <Text className="font-body-semibold text-[13px]" style={{ color: on ? colors.primary : colors.foreground }}>{on ? "Shortlisted" : "Shortlist"}</Text>
    </Pressable>
  );
}

/**
 * Card and minimalist logo options inside Launch Decisions. All options are undecided; the only state is a
 * shortlist kept on this device. No studio settings, decision answers, uploads or messages are written.
 */
export function CardLogoChooser() {
  const colors = useThemeColors();
  const [family, setFamily] = useState<CardFamilyFilter>("All");
  const [previewLogo, setPreviewLogo] = useState<MiniLogoId>("none");
  const [shortlist, setShortlist] = useState<CardShortlist>(EMPTY_SHORTLIST);
  const [onlyShortlisted, setOnlyShortlisted] = useState(false);
  const [listWidth, setListWidth] = useState(0);

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(SHORTLIST_STORAGE_KEY)
      .then((raw) => live && setShortlist(parseShortlist(raw)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  function update(next: CardShortlist) {
    setShortlist(next);
    AsyncStorage.setItem(SHORTLIST_STORAGE_KEY, JSON.stringify(next)).catch(() => undefined);
  }

  const byFamily = family === "All" ? CARD_DESIGNS : CARD_DESIGNS.filter((c) => c.family === family);
  const visible = onlyShortlisted ? byFamily.filter((c) => shortlist.cards.includes(c.id)) : byFamily;
  const listed = shortlist.cards.length + shortlist.logos.length;

  // Item padding 14 on each side; faces sit side by side once there is room for two readable cards.
  const inner = Math.max(0, listWidth - 30);
  const sideBySide = inner >= 600;
  const faceW = listWidth ? Math.floor(sideBySide ? (inner - 14) / 2 : Math.min(inner, 440)) : 0;

  return (
    <View nativeID="card-logo-options" testID="card-logo-options" className="gap-item rounded-card border-hairline border-foreground/15 bg-card p-inset">
      <View className="flex-row items-start justify-between gap-item">
        <View className="flex-1 gap-[2px]">
          <Text className="font-body-semibold text-[11px] uppercase tracking-[1px] text-muted-foreground">Options to compare · Nothing decided</Text>
          <Text accessibilityRole="header" className="font-display text-[24px] leading-[28px] text-card-foreground">Business Cards &amp; Minimal Logos</Text>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            {CARD_DESIGNS.length} matched front + back card designs and {MINI_LOGOS.length - 1} optional minimalist logos (or no logo). Every option is undecided. Star favorites to build a shortlist that stays on this device only — nothing is saved to the studio, sent, or published. Previews, not print-ready files.
          </Text>
        </View>
        <Pill label="Undecided" tone="neutral" />
      </View>

      <View className="flex-row flex-wrap items-center justify-between gap-stack rounded-card border-hairline border-foreground/15 px-item py-[10px]" style={{ backgroundColor: colors.background }}>
        <Text testID="card-shortlist-count" className="font-body-medium text-[13px] text-foreground">
          {`Shortlist on this device: ${shortlist.cards.length} card${shortlist.cards.length === 1 ? "" : "s"} · ${shortlist.logos.length} logo${shortlist.logos.length === 1 ? "" : "s"}`}
        </Text>
        <View className="flex-row flex-wrap gap-stack">
          <Pressable
            accessibilityRole="checkbox"
            aria-checked={onlyShortlisted}
            accessibilityLabel="Show shortlisted cards only"
            onPress={() => setOnlyShortlisted((v) => !v)}
            {...spaceKey(() => setOnlyShortlisted((v) => !v))}
            style={{ minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: onlyShortlisted ? colors.primary : `${colors.foreground}33`, backgroundColor: onlyShortlisted ? colors.primary : "transparent", paddingHorizontal: 14, justifyContent: "center" }}
          >
            <Text className="font-body-semibold text-[13px]" style={{ color: onlyShortlisted ? colors.primaryForeground : colors.foreground }}>Shortlisted Only</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear shortlist on this device"
            disabled={listed === 0}
            onPress={() => update(EMPTY_SHORTLIST)}
            style={{ minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: `${colors.foreground}33`, paddingHorizontal: 14, justifyContent: "center", opacity: listed === 0 ? 0.45 : 1 }}
          >
            <Text className="font-body-semibold text-[13px] text-foreground">Clear Shortlist</Text>
          </Pressable>
        </View>
      </View>

      <View className="gap-stack">
        <Text accessibilityRole="header" className="font-body-semibold text-[15px] text-card-foreground">Optional Minimalist Logos</Text>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">Tap a logo to preview it on every card below. Previewing is not choosing.</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Preview a logo on the cards" className="flex-row flex-wrap gap-stack">
          {MINI_LOGOS.map((l) => {
            const on = previewLogo === l.id;
            const starred = shortlist.logos.includes(l.id);
            return (
              <View key={l.id} style={{ width: 150, flexGrow: 1, borderRadius: 14, borderWidth: on ? 2 : 1, borderColor: on ? colors.primary : `${colors.foreground}1A`, backgroundColor: colors.background, padding: 8, gap: 8 }}>
                <Pressable
                  testID={`logo-preview-${l.id}`}
                  accessibilityRole="radio"
                  aria-checked={on}
                  accessibilityLabel={`Preview ${l.name} on cards`}
                  onPress={() => setPreviewLogo(l.id)}
                  {...spaceKey(() => setPreviewLogo(l.id))}
                  style={{ minHeight: 64, alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 10, backgroundColor: "#FBF8F4" }}
                >
                  {l.id === "none" ? (
                    <Text className="font-body-medium text-[12px]" style={{ color: "#6F645E" }}>Type Only</Text>
                  ) : (
                    <MiniLogo id={l.id} color="#9E1457" size={24} />
                  )}
                  <Text className="font-body-semibold text-[12px]" style={{ color: "#12080D" }}>{l.name}{on ? " · previewing" : ""}</Text>
                </Pressable>
                <StarToggle testID={`logo-star-${l.id}`} on={starred} label={`Shortlist logo: ${l.name}`} onToggle={() => update({ ...shortlist, logos: toggleIn(shortlist.logos, l.id) })} />
              </View>
            );
          })}
        </View>
      </View>

      <View className="gap-stack">
        <Text accessibilityRole="header" className="font-body-semibold text-[15px] text-card-foreground">Card Designs</Text>
        <Chips label="Filter card styles" options={CARD_FAMILIES.map((f) => ({ label: f, value: f }))} value={family} onChange={(v) => setFamily(v as CardFamilyFilter)} />
      </View>

      <View testID="card-design-list" onLayout={(e: LayoutChangeEvent) => setListWidth(e.nativeEvent.layout.width)} className="gap-item">
        {visible.length === 0 ? (
          <Text className="text-[13px] text-muted-foreground">{onlyShortlisted ? "No shortlisted cards in this style yet." : "No cards in this style."}</Text>
        ) : null}
        {faceW > 0
          ? visible.map((design, i) => {
              const starred = shortlist.cards.includes(design.id);
              return (
                <View
                  key={design.id}
                  testID={`card-option-${design.id}`}
                  style={{ borderRadius: 16, borderWidth: starred ? 2 : 1, borderColor: starred ? colors.primary : `${colors.foreground}1A`, backgroundColor: colors.background, padding: 14, gap: 12 }}
                >
                  <View className="flex-row flex-wrap items-center justify-between gap-stack">
                    <View className="flex-1 gap-[2px]" style={{ minWidth: 180 }}>
                      <Text className="font-body-semibold text-[15px] text-card-foreground">{`${CARD_DESIGNS.indexOf(design) + 1}. ${design.name}`}</Text>
                      <Text className="text-[12px] leading-[17px] text-muted-foreground">{`${design.family} · ${design.note}`}</Text>
                    </View>
                    <View className="flex-row items-center gap-stack">
                      <Pill label="Undecided" tone="neutral" />
                      <StarToggle testID={`card-star-${design.id}`} on={starred} label={`Shortlist card: ${design.name}`} onToggle={() => update({ ...shortlist, cards: toggleIn(shortlist.cards, design.id) })} />
                    </View>
                  </View>
                  <View style={{ flexDirection: sideBySide ? "row" : "column", gap: 14, alignItems: sideBySide ? "flex-start" : "center" }}>
                    <View style={{ gap: 5 }}>
                      <Text className="font-body-semibold text-[10px] uppercase tracking-[1px] text-muted-foreground">Front</Text>
                      <FrontFace design={design} logo={previewLogo} w={faceW} />
                    </View>
                    <View style={{ gap: 5 }}>
                      <Text className="font-body-semibold text-[10px] uppercase tracking-[1px] text-muted-foreground">Back</Text>
                      <BackFace design={design} logo={previewLogo} w={faceW} />
                    </View>
                  </View>
                  {i === 0 ? <Text className="text-[11px] text-muted-foreground">Shown at 3.5 × 2 in proportions. Preview only — not print-ready.</Text> : null}
                </View>
              );
            })
          : null}
      </View>
    </View>
  );
}
