// Business card + minimalist logo options for Launch Decisions.
// Every option starts and stays undecided here: nothing is locked, saved to the studio database, sent or published.
// The shortlist lives only on this device (AsyncStorage / localStorage).

import { business } from "./catalog";

/**
 * Only published, public details. The street address is deliberately left off: whether the public sees the street
 * or only "Central Phoenix" is still an open Launch Decision (handoff task "confirmAddress"). No prices or email.
 */
export const CARD_FACTS = {
  wordTop: "LOC'D IN",
  wordBottom: "with Faith",
  name: business.name,
  owner: business.owner,
  phone: business.phone,
  instagram: `@${business.instagram}`,
  /** The published site (repo CNAME). */
  website: "locdinwithfaith.oilgateai.com",
  area: "Central Phoenix, AZ",
  role: "Loctician",
  tagline: "Lock in your chair.",
  serviceLine: "Retwists · Styles · Reattachments",
  services: ["Retwists", "Styles", "Treatments", "Loc reattachments"],
  visitLine: "At the studio, or Faith comes to you.",
} as const;

export const CARD_FAMILIES = ["All", "Soft & Pretty", "Bold Flyer", "Editorial", "Minimal"] as const;
export type CardFamilyFilter = (typeof CARD_FAMILIES)[number];
export type CardFamily = Exclude<CardFamilyFilter, "All">;

export type FrontLayout =
  | "center-script"
  | "left-stack"
  | "frame"
  | "band"
  | "split"
  | "big-initial"
  | "corner"
  | "pill"
  | "arch"
  | "ticket";

export type BackLayout = "contact-list" | "centered" | "appointment" | "services" | "columns" | "book-cta";

export interface FacePalette {
  paper: string;
  ink: string;
  accent: string;
  muted: string;
}

export interface CardDesign {
  id: string;
  name: string;
  family: CardFamily;
  note: string;
  front: FrontLayout;
  back: BackLayout;
  frontPalette: FacePalette;
  backPalette: FacePalette;
  /** Main wordmark type: Cormorant serif or DM Sans caps. */
  type: "serif" | "sans";
  /** Whether the back layout supports a QR code preview. */
  qr: boolean;
}

const P = {
  blush: { paper: "#FDF6F9", ink: "#12080D", accent: "#9E1457", muted: "#6F645E" },
  cream: { paper: "#FBF8F4", ink: "#12080D", accent: "#B0185F", muted: "#6F645E" },
  white: { paper: "#FFFFFF", ink: "#12080D", accent: "#9E1457", muted: "#5E5459" },
  berry: { paper: "#9E1457", ink: "#FFFFFF", accent: "#FFD3E8", muted: "#F6C9DD" },
  night: { paper: "#0B0508", ink: "#FFFFFF", accent: "#FF6BB5", muted: "#C8B8C0" },
  ink: { paper: "#12080D", ink: "#FBF8F4", accent: "#FF9ECF", muted: "#C8B8C0" },
  bubblegum: { paper: "#FFD3E8", ink: "#12080D", accent: "#9E1457", muted: "#5A2A40" },
  hotpink: { paper: "#FF6BB5", ink: "#12080D", accent: "#4A0A2B", muted: "#3A0F24" },
  rose: { paper: "#F7E4EC", ink: "#2A0F1C", accent: "#9E1457", muted: "#6B4656" },
} satisfies Record<string, FacePalette>;

export const CARD_DESIGNS: CardDesign[] = [
  { id: "card-signature-blush", name: "Signature Blush", family: "Soft & Pretty", note: "Centered script wordmark on blush; berry contact back.", front: "center-script", back: "contact-list", frontPalette: P.blush, backPalette: P.berry, type: "serif", qr: true },
  { id: "card-midnight-glow", name: "Midnight Glow", family: "Bold Flyer", note: "Black card, hot-pink script, centered contact back.", front: "center-script", back: "centered", frontPalette: P.night, backPalette: P.night, type: "serif", qr: false },
  { id: "card-salon-frame", name: "Salon Frame", family: "Editorial", note: "Hairline inner frame, classic salon card with appointment back.", front: "frame", back: "appointment", frontPalette: P.cream, backPalette: P.cream, type: "serif", qr: false },
  { id: "card-berry-band", name: "Berry Band", family: "Bold Flyer", note: "Bold caps over a solid berry tagline band.", front: "band", back: "services", frontPalette: P.white, backPalette: P.blush, type: "sans", qr: false },
  { id: "card-split-block", name: "Split Block", family: "Editorial", note: "Half berry color block, half clean type.", front: "split", back: "columns", frontPalette: P.white, backPalette: P.white, type: "serif", qr: true },
  { id: "card-big-f", name: "Big F Italic", family: "Editorial", note: "Oversized italic F with a small tracked wordmark.", front: "big-initial", back: "contact-list", frontPalette: P.rose, backPalette: P.white, type: "serif", qr: true },
  { id: "card-quiet-corner", name: "Quiet Corner", family: "Minimal", note: "Mostly white space; wordmark tucked bottom-left.", front: "corner", back: "contact-list", frontPalette: P.white, backPalette: P.white, type: "sans", qr: true },
  { id: "card-foil-pill", name: "Foil Pill", family: "Bold Flyer", note: "Flyer-style solid pill LOC'D IN with script Faith.", front: "pill", back: "book-cta", frontPalette: P.bubblegum, backPalette: P.berry, type: "serif", qr: true },
  { id: "card-arched-studio", name: "Arched Studio", family: "Editorial", note: "Soft arch over a wide serif wordmark.", front: "arch", back: "centered", frontPalette: P.cream, backPalette: P.berry, type: "serif", qr: false },
  { id: "card-glossy-ticket", name: "Glossy Ticket", family: "Bold Flyer", note: "Salon ticket stub with a dotted tear line.", front: "ticket", back: "appointment", frontPalette: P.hotpink, backPalette: P.white, type: "sans", qr: false },
  { id: "card-left-stack-ink", name: "Ink Stack", family: "Minimal", note: "Left-aligned stacked serif on near-black.", front: "left-stack", back: "columns", frontPalette: P.ink, backPalette: P.ink, type: "serif", qr: true },
  { id: "card-bubblegum-script", name: "Bubblegum Script", family: "Soft & Pretty", note: "All-pink card with berry script and a sweet back.", front: "center-script", back: "services", frontPalette: P.bubblegum, backPalette: P.bubblegum, type: "serif", qr: false },
  { id: "card-rose-frame", name: "Rose Frame", family: "Soft & Pretty", note: "Dusty rose with a framed wordmark; book-online back.", front: "frame", back: "book-cta", frontPalette: P.rose, backPalette: P.rose, type: "serif", qr: true },
  { id: "card-modern-caps", name: "Modern Caps", family: "Minimal", note: "Tracked DM Sans caps, left aligned, no ornament.", front: "left-stack", back: "contact-list", frontPalette: P.white, backPalette: P.blush, type: "sans", qr: true },
  { id: "card-night-band", name: "Night Band", family: "Bold Flyer", note: "Black card with a hot-pink tagline band.", front: "band", back: "columns", frontPalette: P.night, backPalette: P.white, type: "serif", qr: true },
  { id: "card-berry-split", name: "Berry Split", family: "Soft & Pretty", note: "Blush block beside a berry type panel.", front: "split", back: "appointment", frontPalette: P.berry, backPalette: P.blush, type: "sans", qr: false },
  { id: "card-noir-initial", name: "Noir Initial", family: "Editorial", note: "Black card, giant blush F, gallery feel.", front: "big-initial", back: "book-cta", frontPalette: P.ink, backPalette: P.ink, type: "serif", qr: true },
  { id: "card-cream-corner", name: "Cream Corner", family: "Minimal", note: "Warm cream with a serif signature in the corner.", front: "corner", back: "centered", frontPalette: P.cream, backPalette: P.cream, type: "serif", qr: false },
  { id: "card-hotpink-pill", name: "Hot Pink Pill", family: "Bold Flyer", note: "Loud pink with a black pill wordmark.", front: "pill", back: "contact-list", frontPalette: P.hotpink, backPalette: P.night, type: "sans", qr: true },
  { id: "card-blush-arch", name: "Blush Arch", family: "Soft & Pretty", note: "Delicate arch, blush paper, services back.", front: "arch", back: "services", frontPalette: P.blush, backPalette: P.white, type: "serif", qr: false },
  { id: "card-white-ticket", name: "Studio Ticket", family: "Minimal", note: "Clean white ticket with a berry stub.", front: "ticket", back: "columns", frontPalette: P.white, backPalette: P.blush, type: "serif", qr: true },
  { id: "card-berry-centered", name: "Berry Classic", family: "Editorial", note: "Solid berry front, white centered contact back.", front: "center-script", back: "centered", frontPalette: P.berry, backPalette: P.white, type: "serif", qr: false },
];

export type MiniLogoId = "none" | "sparkle" | "heart" | "bow" | "loc" | "f-ring" | "diamond" | "crown" | "beads";

export const MINI_LOGOS: { id: MiniLogoId; name: string }[] = [
  { id: "none", name: "No Logo" },
  { id: "sparkle", name: "Sparkle" },
  { id: "heart", name: "Heart" },
  { id: "bow", name: "Bow" },
  { id: "loc", name: "Loc Strands" },
  { id: "f-ring", name: "F Ring" },
  { id: "diamond", name: "Diamond" },
  { id: "crown", name: "Crown" },
  { id: "beads", name: "Loc Beads" },
];

export interface CardShortlist {
  cards: string[];
  pickedFront: string;
  pickedBack: string;
  frontFavorites: string[];
  backFavorites: string[];
  linked: boolean;
  qrOn: boolean;
  logos: MiniLogoId[];
}

export const SHORTLIST_STORAGE_KEY = "faith.launchDecisions.cardLogoShortlist.v1";
export const EMPTY_SHORTLIST: CardShortlist = {
  cards: [],
  pickedFront: "",
  pickedBack: "",
  frontFavorites: [],
  backFavorites: [],
  linked: true,
  qrOn: true,
  logos: [],
};

const CARD_IDS = new Set(CARD_DESIGNS.map((c) => c.id));
const LOGO_IDS = new Set<string>(MINI_LOGOS.map((l) => l.id));

/** Reads a saved shortlist, dropping anything unknown. Bad or missing data is an empty shortlist. */
export function parseShortlist(raw: string | null | undefined): CardShortlist {
  if (!raw) return EMPTY_SHORTLIST;
  try {
    const v = JSON.parse(raw) as Partial<CardShortlist>;
    const cards = Array.isArray(v.cards) ? v.cards.filter((id): id is string => typeof id === "string" && CARD_IDS.has(id)) : [];
    const uniqueCards = [...new Set(cards)];
    const fallbackCard = uniqueCards[0] ?? "";
    const pickedFront = typeof v.pickedFront === "string" && CARD_IDS.has(v.pickedFront) ? v.pickedFront : fallbackCard;
    const pickedBack = typeof v.pickedBack === "string" && CARD_IDS.has(v.pickedBack) ? v.pickedBack : fallbackCard;
    const frontFavorites = Array.isArray(v.frontFavorites)
      ? v.frontFavorites.filter((id): id is string => typeof id === "string" && CARD_IDS.has(id))
      : uniqueCards;
    const backFavorites = Array.isArray(v.backFavorites)
      ? v.backFavorites.filter((id): id is string => typeof id === "string" && CARD_IDS.has(id))
      : uniqueCards;
    const linked = typeof v.linked === "boolean" ? v.linked : true;
    const qrOn = typeof v.qrOn === "boolean" ? v.qrOn : true;
    const logos = Array.isArray(v.logos) ? v.logos.filter((id): id is MiniLogoId => typeof id === "string" && LOGO_IDS.has(id)) : [];
    return {
      cards: uniqueCards,
      pickedFront,
      pickedBack,
      frontFavorites: [...new Set(frontFavorites)],
      backFavorites: [...new Set(backFavorites)],
      linked,
      qrOn,
      logos: [...new Set(logos)],
    };
  } catch {
    return EMPTY_SHORTLIST;
  }
}

export type CardFilterKey = "all" | "saved" | "qr" | "decided";

export interface IndexedCardDesign {
  d: CardDesign;
  i: number;
}

export function filterCardsForSide(
  designs: readonly CardDesign[],
  filter: CardFilterKey,
  opts: { favorites: readonly string[]; pickedId: string },
): IndexedCardDesign[] {
  return designs
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => {
      if (filter === "saved") return opts.favorites.includes(d.id);
      if (filter === "qr") return d.qr;
      if (filter === "decided") return Boolean(opts.pickedId) && opts.pickedId === d.id;
      return true;
    });
}

export function filterCardsForGrid(
  designs: readonly CardDesign[],
  filter: CardFilterKey,
  opts: {
    frontFavorites: readonly string[];
    backFavorites: readonly string[];
    pickedFront: string;
    pickedBack: string;
  },
): IndexedCardDesign[] {
  if (filter === "all" || filter === "qr") {
    return filterCardsForSide(designs, filter, { favorites: opts.frontFavorites, pickedId: opts.pickedFront });
  }
  return designs
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => {
      if (filter === "saved") {
        return opts.frontFavorites.includes(d.id) || opts.backFavorites.includes(d.id);
      }
      if (filter === "decided") {
        return (
          (Boolean(opts.pickedFront) && opts.pickedFront === d.id) ||
          (Boolean(opts.pickedBack) && opts.pickedBack === d.id)
        );
      }
      return true;
    });
}

export interface CardFilterCounts {
  all: number;
  saved: number;
  qr: number;
  decided: number;
}

export function getCardFilterCounts(
  designs: readonly CardDesign[],
  opts: {
    frontFavorites: readonly string[];
    backFavorites: readonly string[];
    pickedFront: string;
    pickedBack: string;
  },
): CardFilterCounts {
  return {
    all: designs.length,
    saved: opts.frontFavorites.length + opts.backFavorites.length,
    qr: designs.filter((d) => d.qr).length,
    decided: opts.pickedFront || opts.pickedBack ? 1 : 0,
  };
}

export function toggleIn<T extends string>(list: readonly T[], id: T): T[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
