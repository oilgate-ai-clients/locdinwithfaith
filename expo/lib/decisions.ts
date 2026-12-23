import { parseJson } from "./studio";

export type HandoffTaskKey =
  | "connectStripe"
  | "confirmAddress"
  | "approvePricing"
  | "pickAiVoice"
  | "confirmPortfolio"
  | "goLiveSignOff";

export const HANDOFF_TASK_KEYS: HandoffTaskKey[] = [
  "connectStripe",
  "confirmAddress",
  "approvePricing",
  "pickAiVoice",
  "confirmPortfolio",
  "goLiveSignOff",
];

export interface HandoffTaskMeta {
  key: HandoffTaskKey;
  title: string;
  description: string;
  actionLabel: string;
  route: "/admin/settings" | "/admin/services" | "/admin/communications" | "/admin/photos" | "/admin/reviews" | "/admin";
}

export const HANDOFF_TASKS: HandoffTaskMeta[] = [
  {
    key: "connectStripe",
    title: "Connect Stripe payout account",
    description: "Link Faith's bank account in Stripe so online deposits and full payments go straight to her.",
    actionLabel: "Open Settings",
    route: "/admin/settings",
  },
  {
    key: "confirmAddress",
    title: "Confirm public address vs. Central Phoenix label",
    description: "Decide whether visitors see the full street address or just the Central Phoenix area before booking.",
    actionLabel: "Address & Privacy",
    route: "/admin/settings",
  },
  {
    key: "approvePricing",
    title: "Approve initial service prices & deposit amounts",
    description: "Double-check every service price, duration, deposit amount, and travel fee before taking bookings.",
    actionLabel: "Review Services",
    route: "/admin/services",
  },
  {
    key: "pickAiVoice",
    title: "Pick & save Communications AI voice & templates",
    description: "Choose her AI voice, emoji level, sign-off name, and polish each client message template.",
    actionLabel: "Open Communications",
    route: "/admin/communications",
  },
  {
    key: "confirmPortfolio",
    title: "Confirm final portfolio photos & reviews",
    description: "Verify the featured gallery photos, captions, and approved client reviews shown publicly.",
    actionLabel: "Review Photos",
    route: "/admin/photos",
  },
  {
    key: "goLiveSignOff",
    title: "Final Go-Live sign-off",
    description: "Everything is tested and ready to hand over to Faith as her live booking studio.",
    actionLabel: "View Overview",
    route: "/admin",
  },
];

export interface HandoffTaskState {
  done: boolean;
  note?: string;
  decidedAt?: string;
}

export interface AppDecisions {
  logo: {
    brandLogoKey: string;
    decidedAt?: string;
  };
  handoff: Record<HandoffTaskKey, HandoffTaskState>;
}

export type DecisionKey = "logo" | HandoffTaskKey;

export const DEFAULT_DECISIONS: AppDecisions = {
  logo: {
    brandLogoKey: "faith-studio-signature",
  },
  handoff: {
    connectStripe: { done: false },
    confirmAddress: { done: false },
    approvePricing: { done: false },
    pickAiVoice: { done: false },
    confirmPortfolio: { done: false },
    goLiveSignOff: { done: false },
  },
};

export function parseDecisions(
  raw: string | undefined | null,
  fallbackLogoKey?: string,
): AppDecisions {
  const saved = parseJson<Record<string, unknown>>(raw, {});
  const logoSaved = (saved.logo && typeof saved.logo === "object" ? saved.logo : {}) as Record<string, unknown>;
  const handoffSaved = (saved.handoff && typeof saved.handoff === "object" ? saved.handoff : {}) as Record<string, unknown>;

  const str = (v: unknown, def: string) =>
    typeof v === "string" && v.trim() ? v.trim() : def;
  const ts = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

  const handoff = {} as Record<HandoffTaskKey, HandoffTaskState>;
  for (const key of HANDOFF_TASK_KEYS) {
    const item = (handoffSaved[key] && typeof handoffSaved[key] === "object"
      ? handoffSaved[key]
      : {}) as Record<string, unknown>;
    handoff[key] = {
      done: item.done === true,
      note: typeof item.note === "string" ? item.note.trim() : undefined,
      decidedAt: ts(item.decidedAt),
    };
  }

  return {
    logo: {
      brandLogoKey: str(logoSaved.brandLogoKey, fallbackLogoKey || DEFAULT_DECISIONS.logo.brandLogoKey),
      decidedAt: ts(logoSaved.decidedAt),
    },
    handoff,
  };
}

export function countDecisions(decisions: AppDecisions): {
  decided: number;
  pending: number;
  total: number;
  status: Record<DecisionKey, boolean>;
} {
  const status = {
    logo: Boolean(decisions.logo.decidedAt),
    connectStripe: Boolean(decisions.handoff.connectStripe?.done),
    confirmAddress: Boolean(decisions.handoff.confirmAddress?.done),
    approvePricing: Boolean(decisions.handoff.approvePricing?.done),
    pickAiVoice: Boolean(decisions.handoff.pickAiVoice?.done),
    confirmPortfolio: Boolean(decisions.handoff.confirmPortfolio?.done),
    goLiveSignOff: Boolean(decisions.handoff.goLiveSignOff?.done),
  } satisfies Record<DecisionKey, boolean>;

  const total = 1 + HANDOFF_TASK_KEYS.length;
  const decided = Object.values(status).filter(Boolean).length;
  return {
    decided,
    pending: total - decided,
    total,
    status,
  };
}
/** Canonical 7-section Unified Launch Handoff Matrix (chosen by Fable 5.2). */
export const CANONICAL_DECISION_SECTION_IDS = [
  "brand_logo",
  "payments_stripe",
  "public_address_hours",
  "pricing_deposit_rules",
  "communications",
  "public_content",
  "go_live_signoff",
] as const;

export type CanonicalDecisionSectionId = (typeof CANONICAL_DECISION_SECTION_IDS)[number];

export const CANONICAL_SETTINGS_TOC = [
  { id: "general", label: "Business Info" },
  { id: "branding", label: "Branding" },
  { id: "visibility", label: "Public Visibility" },
  { id: "hours", label: "Hours" },
  { id: "services", label: "Services & Pricing" },
  { id: "booking", label: "Booking Rules" },
  { id: "payments", label: "Payments" },
  { id: "notifications", label: "Notifications" },
  { id: "integrations", label: "Integrations" },
  { id: "team", label: "Team & Admin Access" },
] as const;

export const LEGACY_TO_CANONICAL_DECISION_ID: Record<DecisionKey, CanonicalDecisionSectionId> = {
  logo: "brand_logo",
  connectStripe: "payments_stripe",
  confirmAddress: "public_address_hours",
  approvePricing: "pricing_deposit_rules",
  pickAiVoice: "communications",
  confirmPortfolio: "public_content",
  goLiveSignOff: "go_live_signoff",
};
