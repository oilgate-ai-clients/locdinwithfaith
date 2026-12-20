import type { ColorValue, StyleProp, ViewStyle } from "react-native";
import { View } from "react-native";
import Svg, { Circle, Line, Path, Polygon, Polyline, Rect } from "react-native-svg";

import { materialSymbol } from "@/lib/symbols";

export type SymbolNameInput =
  | string
  | {
      ios?: string;
      android?: string;
      web?: string;
    };

export interface SymbolIconProps {
  name: SymbolNameInput;
  size?: number;
  tintColor?: ColorValue;
  weight?: unknown;
  style?: StyleProp<ViewStyle>;
  resizeMode?: string;
  type?: string;
  colors?: unknown;
  accessibilityLabel?: string;
}

function resolveKey(name: SymbolNameInput): { key: string; filled: boolean } {
  const rawIos = typeof name === "string" ? name : name?.ios ?? "";
  const rawWeb = typeof name === "string" ? "" : name?.web ?? name?.android ?? "";
  const filled = /\.fill(\b|$)/.test(rawIos) || /\.fill(\b|$)/.test(rawWeb);
  const mapped = rawWeb || (rawIos ? materialSymbol(rawIos) ?? rawIos : "");
  const normalized = (mapped || rawIos || "circle")
    .replace(/\.fill$/g, "")
    .replace(/-/g, "_")
    .trim()
    .toLowerCase();
  return { key: normalized, filled };
}

function colorString(tintColor: ColorValue | undefined): string {
  return typeof tintColor === "string" && tintColor.trim() ? tintColor : "currentColor";
}

function renderVector(key: string, color: string, filled: boolean) {
  const stroke = {
    stroke: color,
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  };

  switch (key) {
    // Navigation & Arrows
    case "chevron_left":
    case "chevron.left":
      return <Polyline points="15 18 9 12 15 6" {...stroke} />;
    case "chevron_right":
    case "chevron.right":
      return <Polyline points="9 18 15 12 9 6" {...stroke} />;
    case "expand_less":
    case "chevron.up":
    case "chevron_up":
      return <Polyline points="18 15 12 9 6 15" {...stroke} />;
    case "expand_more":
    case "chevron.down":
    case "chevron_down":
      return <Polyline points="6 9 12 15 18 9" {...stroke} />;
    case "arrow_back":
    case "arrow.left":
      return (
        <>
          <Line x1="19" y1="12" x2="5" y2="12" {...stroke} />
          <Polyline points="12 19 5 12 12 5" {...stroke} />
        </>
      );
    case "arrow_forward":
    case "arrow.right":
      return (
        <>
          <Line x1="5" y1="12" x2="19" y2="12" {...stroke} />
          <Polyline points="12 5 19 12 12 19" {...stroke} />
        </>
      );
    case "arrow_upward":
    case "arrow.up":
      return (
        <>
          <Line x1="12" y1="19" x2="12" y2="5" {...stroke} />
          <Polyline points="5 12 12 5 19 12" {...stroke} />
        </>
      );
    case "arrow_downward":
    case "arrow.down":
      return (
        <>
          <Line x1="12" y1="5" x2="12" y2="19" {...stroke} />
          <Polyline points="19 12 12 19 5 12" {...stroke} />
        </>
      );

    // Core Tabs
    case "home":
    case "house":
      return filled ? (
        <Path
          d="M12 3.2 3.5 10.1a1 1 0 0 0-.37.78V20a1 1 0 0 0 1 1H9.5v-5.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V21h5.37a1 1 0 0 0 1-1v-9.12a1 1 0 0 0-.37-.78L12 3.2Z"
          fill={color}
        />
      ) : (
        <>
          <Path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9.5Z" {...stroke} />
          <Path d="M9.5 21v-6h5v6" {...stroke} />
        </>
      );
    case "content_cut":
    case "scissors":
      return (
        <>
          <Circle cx="6" cy="6.5" r="2.75" {...stroke} />
          <Circle cx="6" cy="17.5" r="2.75" {...stroke} />
          <Line x1="20" y1="4.5" x2="8.12" y2="15.38" {...stroke} />
          <Line x1="14.5" y1="14.5" x2="20" y2="19.5" {...stroke} />
          <Line x1="8.12" y1="8.62" x2="12" y2="12" {...stroke} />
        </>
      );
    case "photo_library":
    case "photo.on.rectangle":
    case "image":
    case "photo":
      return filled ? (
        <>
          <Rect x="3" y="4" width="18" height="16" rx="2.5" fill={color} opacity={0.9} />
          <Circle cx="8.5" cy="9.5" r="1.5" fill="#000" opacity={0.28} />
          <Path d="M4.5 18 9 13l3.5 3.5 3-3L20 18Z" fill="#000" opacity={0.22} />
        </>
      ) : (
        <>
          <Rect x="3" y="4" width="18" height="16" rx="2.5" {...stroke} />
          <Circle cx="8.5" cy="9.5" r="1.5" fill={color} />
          <Path d="m21 15.5-4.5-4.5a1.5 1.5 0 0 0-2.1 0L7 18.4" {...stroke} />
        </>
      );

    // People & Account
    case "person":
      return filled ? (
        <>
          <Circle cx="12" cy="8.2" r="4" fill={color} />
          <Path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" fill={color} />
        </>
      ) : (
        <>
          <Circle cx="12" cy="8.2" r="3.8" {...stroke} />
          <Path d="M5 20.5a7 7 0 0 1 14 0" {...stroke} />
        </>
      );
    case "account_circle":
    case "person.circle":
      return (
        <>
          <Circle cx="12" cy="12" r="9.2" {...stroke} />
          <Circle cx="12" cy="9.6" r="2.8" fill={filled ? color : "none"} stroke={color} strokeWidth={1.7} />
          <Path d="M6.8 18.5a6.2 6.2 0 0 1 10.4 0" {...stroke} />
        </>
      );
    case "group":
    case "groups":
    case "person.2":
    case "person.3":
      return (
        <>
          <Circle cx="9" cy="8.5" r="3" {...stroke} />
          <Path d="M3.5 19.5a5.5 5.5 0 0 1 11 0" {...stroke} />
          <Circle cx="17" cy="9.5" r="2.3" {...stroke} />
          <Path d="M16 14.5a4.5 4.5 0 0 1 4.5 4.5" {...stroke} />
        </>
      );
    case "person_add":
    case "person.badge.plus":
      return (
        <>
          <Circle cx="10" cy="8.5" r="3.5" {...stroke} />
          <Path d="M3.5 20a6.5 6.5 0 0 1 13 0" {...stroke} />
          <Line x1="19" y1="8" x2="19" y2="14" {...stroke} />
          <Line x1="16" y1="11" x2="22" y2="11" {...stroke} />
        </>
      );

    // Checks, Close, Plus, Minus
    case "check":
    case "checkmark":
      return <Polyline points="20 6 9 17 4 12" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
    case "check_circle":
    case "checkmark.circle":
      return filled ? (
        <>
          <Circle cx="12" cy="12" r="9.5" fill={color} />
          <Polyline points="16.5 8.8 10.5 15 7.5 12" stroke="#FFFFFF" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      ) : (
        <>
          <Circle cx="12" cy="12" r="9.2" {...stroke} />
          <Polyline points="16 9 10.5 14.8 8 12.2" {...stroke} />
        </>
      );
    case "close":
    case "xmark":
      return (
        <>
          <Line x1="18" y1="6" x2="6" y2="18" {...stroke} />
          <Line x1="6" y1="6" x2="18" y2="18" {...stroke} />
        </>
      );
    case "cancel":
    case "xmark.circle":
      return (
        <>
          <Circle cx="12" cy="12" r="9.2" {...stroke} />
          <Line x1="15" y1="9" x2="9" y2="15" {...stroke} />
          <Line x1="9" y1="9" x2="15" y2="15" {...stroke} />
        </>
      );
    case "add":
    case "plus":
      return (
        <>
          <Line x1="12" y1="5" x2="12" y2="19" {...stroke} />
          <Line x1="5" y1="12" x2="19" y2="12" {...stroke} />
        </>
      );
    case "add_circle":
    case "plus.circle":
      return (
        <>
          <Circle cx="12" cy="12" r="9.2" {...stroke} />
          <Line x1="12" y1="8" x2="12" y2="16" {...stroke} />
          <Line x1="8" y1="12" x2="16" y2="12" {...stroke} />
        </>
      );
    case "remove":
    case "minus":
      return <Line x1="5" y1="12" x2="19" y2="12" {...stroke} />;
    case "remove_circle":
    case "minus.circle":
      return (
        <>
          <Circle cx="12" cy="12" r="9.2" fill={filled ? color : "none"} stroke={color} strokeWidth={1.9} />
          <Line x1="8" y1="12" x2="16" y2="12" stroke={filled ? "#FFFFFF" : color} strokeWidth={2} strokeLinecap="round" />
        </>
      );

    // Editing & Actions
    case "edit":
    case "pencil":
      return (
        <>
          <Path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5Z" {...stroke} />
          <Line x1="14.5" y1="5.5" x2="18.5" y2="9.5" {...stroke} />
        </>
      );
    case "edit_note":
    case "square.and.pencil":
      return (
        <>
          <Path d="M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6" {...stroke} />
          <Path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5Z" {...stroke} />
        </>
      );
    case "delete":
    case "trash":
      return (
        <>
          <Polyline points="3 6 5 6 21 6" {...stroke} />
          <Path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" {...stroke} />
          <Path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" {...stroke} />
        </>
      );
    case "more_horiz":
    case "ellipsis":
    case "ellipsis.circle":
      return (
        <>
          <Circle cx="5" cy="12" r="1.7" fill={color} />
          <Circle cx="12" cy="12" r="1.7" fill={color} />
          <Circle cx="19" cy="12" r="1.7" fill={color} />
        </>
      );
    case "more_vert":
      return (
        <>
          <Circle cx="12" cy="5" r="1.7" fill={color} />
          <Circle cx="12" cy="12" r="1.7" fill={color} />
          <Circle cx="12" cy="19" r="1.7" fill={color} />
        </>
      );
    case "refresh":
    case "arrow.clockwise":
    case "sync":
      return (
        <>
          <Path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" {...stroke} />
          <Polyline points="21 3 21 8 16 8" {...stroke} />
        </>
      );
    case "auto_awesome":
    case "sparkles":
      return (
        <>
          <Path d="M12 2.5 13.9 8.1 19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9L12 2.5Z" fill={filled ? color : "none"} stroke={color} strokeWidth={1.7} strokeLinejoin="round" />
          <Path d="M19 15.5 19.8 18 22 18.8l-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.5Z" fill={color} />
        </>
      );
    case "search":
    case "magnifyingglass":
      return (
        <>
          <Circle cx="11" cy="11" r="7" {...stroke} />
          <Line x1="20" y1="20" x2="16.2" y2="16.2" {...stroke} />
        </>
      );

    // Communication & Documents
    case "chat_bubble":
    case "message":
    case "bubble":
      return (
        <Path
          d="M20 14.5a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8.5Z"
          fill={filled ? color : "none"}
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "call":
    case "phone":
      return (
        <Path
          d="M21 16.5v3a2 2 0 0 1-2.18 2A19.6 19.6 0 0 1 3 5.18 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.8a2 2 0 0 1-.45 2.11L9 10.9a15.5 15.5 0 0 0 4.1 4.1l1.27-1.25a2 2 0 0 1 2.11-.45c.9.34 1.84.57 2.8.7A2 2 0 0 1 21 16.5Z"
          fill={filled ? color : "none"}
          stroke={color}
          strokeWidth={1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "mail":
    case "envelope":
      return (
        <>
          <Rect x="3" y="5" width="18" height="14" rx="2" {...stroke} />
          <Polyline points="3.5 6.5 12 13 20.5 6.5" {...stroke} />
        </>
      );
    case "send":
    case "paperplane":
      return <Polygon points="22 2 11 13 15 22 22 2 2 9 11 13" {...stroke} />;
    case "description":
    case "doc":
    case "doc.text":
    case "sticky_note_2":
    case "note.text":
      return (
        <>
          <Path d="M14 2.8H6.5A2 2 0 0 0 4.5 4.8v14.4a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.3L14 2.8Z" {...stroke} />
          <Polyline points="14 2.8 14 8.3 19.5 8.3" {...stroke} />
          <Line x1="8.5" y1="13" x2="15.5" y2="13" {...stroke} />
          <Line x1="8.5" y1="17" x2="13.5" y2="17" {...stroke} />
        </>
      );

    // Calendar, Time & Status
    case "calendar_today":
    case "calendar":
      return (
        <>
          <Rect x="3" y="5" width="18" height="16" rx="2" {...stroke} />
          <Line x1="16" y1="3" x2="16" y2="7" {...stroke} />
          <Line x1="8" y1="3" x2="8" y2="7" {...stroke} />
          <Line x1="3" y1="10" x2="21" y2="10" {...stroke} />
        </>
      );
    case "schedule":
    case "clock":
      return (
        <>
          <Circle cx="12" cy="12" r="9.2" {...stroke} />
          <Polyline points="12 7 12 12 15.5 14" {...stroke} />
        </>
      );
    case "star":
      return (
        <Polygon
          points="12 2.5 14.94 8.46 21.5 9.42 16.75 14.05 17.87 20.58 12 17.5 6.13 20.58 7.25 14.05 2.5 9.42 9.06 8.46 12 2.5"
          fill={filled ? color : "none"}
          stroke={color}
          strokeWidth={1.7}
          strokeLinejoin="round"
        />
      );
    case "favorite":
    case "heart":
      return (
        <Path
          d="M12 20.4C7 16.3 3.5 12.8 3.5 8.8A4.7 4.7 0 0 1 8.2 4.1c1.8 0 3.2 1 3.8 2.3.6-1.3 2-2.3 3.8-2.3a4.7 4.7 0 0 1 4.7 4.7c0 4-3.5 7.5-8.5 11.6Z"
          fill={filled ? color : "none"}
          stroke={color}
          strokeWidth={1.85}
          strokeLinejoin="round"
        />
      );
    case "warning":
    case "exclamationmark.triangle":
      return (
        <>
          <Path d="M10.3 3.9 2.3 18a2 2 0 0 0 1.7 3h16a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" {...stroke} />
          <Line x1="12" y1="9" x2="12" y2="13.5" {...stroke} />
          <Circle cx="12" cy="17" r="1" fill={color} />
        </>
      );
    case "info":
    case "info.circle":
      return (
        <>
          <Circle cx="12" cy="12" r="9.2" {...stroke} />
          <Line x1="12" y1="11.5" x2="12" y2="16.5" {...stroke} />
          <Circle cx="12" cy="8" r="1" fill={color} />
        </>
      );
    case "help":
    case "questionmark.circle":
      return (
        <>
          <Circle cx="12" cy="12" r="9.2" {...stroke} />
          <Path d="M9.5 9.5a2.6 2.6 0 0 1 5 .8c0 1.8-2.5 2.4-2.5 3.7" {...stroke} />
          <Circle cx="12" cy="17" r="1" fill={color} />
        </>
      );

    // Settings, Studio, Theme & Payments
    case "settings":
    case "gear":
    case "gearshape":
      return (
        <>
          <Circle cx="12" cy="12" r="3" {...stroke} />
          <Path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
            stroke={color}
            strokeWidth={1.65}
            strokeLinejoin="round"
            fill="none"
          />
        </>
      );
    case "notifications":
    case "bell":
    case "notifications_active":
    case "bell.badge":
      return (
        <>
          <Path d="M18 8.5A6 6 0 0 0 6 8.5c0 6.5-2.5 8.5-2.5 8.5h17S18 15 18 8.5Z" {...stroke} />
          <Path d="M13.73 20.2a2 2 0 0 1-3.46 0" {...stroke} />
        </>
      );
    case "location_on":
    case "mappin":
    case "mappin.and.ellipse":
      return (
        <>
          <Path d="M20 10.2c0 5.6-8 11.3-8 11.3S4 15.8 4 10.2a8 8 0 1 1 16 0Z" {...stroke} />
          <Circle cx="12" cy="10" r="2.6" fill={filled ? color : "none"} stroke={color} strokeWidth={1.8} />
        </>
      );
    case "storefront":
      return (
        <>
          <Path d="M4 10v10a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V10" {...stroke} />
          <Path d="M2.5 7 4.5 3h15l2 4a2.8 2.8 0 0 1-5 1.5 2.8 2.8 0 0 1-4.5 0 2.8 2.8 0 0 1-4.5 0A2.8 2.8 0 0 1 2.5 7Z" {...stroke} />
        </>
      );
    case "credit_card":
    case "creditcard":
      return (
        <>
          <Rect x="2.5" y="5" width="19" height="14" rx="2" {...stroke} />
          <Line x1="2.5" y1="10" x2="21.5" y2="10" {...stroke} />
        </>
      );
    case "payments":
    case "banknote":
      return (
        <>
          <Rect x="2.5" y="6" width="19" height="12" rx="2" {...stroke} />
          <Circle cx="12" cy="12" r="2.6" {...stroke} />
        </>
      );
    case "bar_chart":
    case "chart.bar":
      return (
        <>
          <Line x1="6" y1="20" x2="6" y2="14" {...stroke} />
          <Line x1="12" y1="20" x2="12" y2="5" {...stroke} />
          <Line x1="18" y1="20" x2="18" y2="10" {...stroke} />
        </>
      );
    case "trending_up":
      return (
        <>
          <Polyline points="21 7 13.5 14.5 9.5 10.5 3 17" {...stroke} />
          <Polyline points="15 7 21 7 21 13" {...stroke} />
        </>
      );
    case "visibility":
    case "eye":
      return (
        <>
          <Path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z" {...stroke} />
          <Circle cx="12" cy="12" r="2.8" {...stroke} />
        </>
      );
    case "visibility_off":
    case "eye.slash":
      return (
        <>
          <Path d="M17.9 17.9A10.7 10.7 0 0 1 12 19.5C5.8 19.5 2 12 2 12a18 18 0 0 1 4.1-5.1M9.9 5.2A9.8 9.8 0 0 1 12 5c6.2 0 10 7 10 7a17 17 0 0 1-2.1 3" {...stroke} />
          <Line x1="3" y1="3" x2="21" y2="21" {...stroke} />
        </>
      );
    case "light_mode":
    case "sun.max":
      return (
        <>
          <Circle cx="12" cy="12" r="4" {...stroke} />
          <Line x1="12" y1="2.5" x2="12" y2="4.5" {...stroke} />
          <Line x1="12" y1="19.5" x2="12" y2="21.5" {...stroke} />
          <Line x1="2.5" y1="12" x2="4.5" y2="12" {...stroke} />
          <Line x1="19.5" y1="12" x2="21.5" y2="12" {...stroke} />
          <Line x1="5.3" y1="5.3" x2="6.7" y2="6.7" {...stroke} />
          <Line x1="17.3" y1="17.3" x2="18.7" y2="18.7" {...stroke} />
          <Line x1="18.7" y1="5.3" x2="17.3" y2="6.7" {...stroke} />
          <Line x1="6.7" y1="17.3" x2="5.3" y2="18.7" {...stroke} />
        </>
      );
    case "dark_mode":
    case "moon":
      return <Path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a6.8 6.8 0 0 0 11 11Z" fill={filled ? color : "none"} stroke={color} strokeWidth={1.85} strokeLinejoin="round" />;
    case "lock":
      return (
        <>
          <Rect x="4.5" y="10.5" width="15" height="10" rx="2" {...stroke} />
          <Path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" {...stroke} />
        </>
      );
    case "shield":
      return <Path d="M12 2.8 4.5 6v6c0 4.8 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.7 7.5-9.5V6L12 2.8Z" {...stroke} />;
    case "photo_camera":
    case "camera":
      return (
        <>
          <Path d="M4 8.5h3l1.5-2.5h7L17 8.5h3a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-7.5a2 2 0 0 1 2-2Z" {...stroke} />
          <Circle cx="12" cy="14" r="3.2" {...stroke} />
        </>
      );
    case "upload":
      return (
        <>
          <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" {...stroke} />
          <Polyline points="17 8 12 3 7 8" {...stroke} />
          <Line x1="12" y1="3" x2="12" y2="15" {...stroke} />
        </>
      );
    case "download":
      return (
        <>
          <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" {...stroke} />
          <Polyline points="7 10 12 15 17 10" {...stroke} />
          <Line x1="12" y1="15" x2="12" y2="3" {...stroke} />
        </>
      );
    case "logout":
      return (
        <>
          <Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" {...stroke} />
          <Polyline points="16 17 21 12 16 7" {...stroke} />
          <Line x1="21" y1="12" x2="9" y2="12" {...stroke} />
        </>
      );
    case "content_copy":
    case "doc.on.doc":
      return (
        <>
          <Rect x="9" y="9" width="12" height="12" rx="2" {...stroke} />
          <Path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" {...stroke} />
        </>
      );
    case "share":
    case "square.and.arrow.up":
      return (
        <>
          <Circle cx="18" cy="5.5" r="2.5" {...stroke} />
          <Circle cx="6" cy="12" r="2.5" {...stroke} />
          <Circle cx="18" cy="18.5" r="2.5" {...stroke} />
          <Line x1="8.3" y1="10.8" x2="15.7" y2="6.7" {...stroke} />
          <Line x1="8.3" y1="13.2" x2="15.7" y2="17.3" {...stroke} />
        </>
      );
    case "tune":
    case "slider":
    case "slider.horizontal.3":
      return (
        <>
          <Line x1="4" y1="7" x2="20" y2="7" {...stroke} />
          <Circle cx="9" cy="7" r="2" fill={color} />
          <Line x1="4" y1="12" x2="20" y2="12" {...stroke} />
          <Circle cx="15" cy="12" r="2" fill={color} />
          <Line x1="4" y1="17" x2="20" y2="17" {...stroke} />
          <Circle cx="10" cy="17" r="2" fill={color} />
        </>
      );
    case "apps":
    case "grid_view":
    case "square.grid.2x2":
      return (
        <>
          <Rect x="4" y="4" width="6.5" height="6.5" rx="1.5" {...stroke} />
          <Rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" {...stroke} />
          <Rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" {...stroke} />
          <Rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" {...stroke} />
        </>
      );
    case "square":
      return <Rect x="4.5" y="4.5" width="15" height="15" rx="2" fill={filled ? color : "none"} stroke={color} strokeWidth={1.9} />;
    case "circle":
    default:
      return <Circle cx="12" cy="12" r={filled ? 8.5 : 7.5} fill={filled ? color : "none"} stroke={color} strokeWidth={1.9} />;
  }
}

/**
 * Web inline SVG icon renderer — zero icon-font dependency, zero tofu (`□`) glyphs.
 */
export function SymbolIcon({ name, size = 22, tintColor, style, accessibilityLabel }: SymbolIconProps) {
  const { key, filled } = resolveKey(name);
  const color = colorString(tintColor);
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessible={Boolean(accessibilityLabel)}
      style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        {renderVector(key, color, filled)}
      </Svg>
    </View>
  );
}

export { SymbolIcon as SymbolView };
