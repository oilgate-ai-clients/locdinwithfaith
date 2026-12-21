import { business as publishedBusiness } from "./catalog";
import { parseJson } from "./studio";

export type DecisionKey =
  | "logo"
  | "address"
  | "payments"
  | "tipReview"
  | "policies"
  | "messaging"
  | "hoursTravel"
  | "contactVisibility";

export const DECISION_KEYS: DecisionKey[] = [
  "logo",
  "address",
  "payments",
  "tipReview",
  "policies",
  "messaging",
  "hoursTravel",
  "contactVisibility",
];

export type AddressVisibilityMode = "public" | "private_area";
export type DefaultDepositMode = "deposit" | "full" | "card_on_file";
export type TipReviewTiming = "immediate" | "2_hours" | "next_morning";
export type PolicyNoticeWindow = "24h" | "48h";
export type PolicyGracePeriod = "15m" | "30m";
export type PolicyDepositRule = "transferable_once" | "non_refundable";
export type AiTonePreset = "bubbly_warm" | "luxury_minimal" | "direct_friendly";

export interface AppDecisions {
  logo: {
    brandLogoKey: string;
    decidedAt?: string;
  };
  address: {
    mode: AddressVisibilityMode;
    studioAddress: string;
    homeAddress: string;
    decidedAt?: string;
  };
  payments: {
    depositRequired: boolean;
    allowPayInFull: boolean;
    allowSaveCardOnFile: boolean;
    defaultMode: DefaultDepositMode;
    decidedAt?: string;
  };
  tipReview: {
    enabled: boolean;
    timing: TipReviewTiming;
    decidedAt?: string;
  };
  policies: {
    noticeWindow: PolicyNoticeWindow;
    gracePeriod: PolicyGracePeriod;
    depositRule: PolicyDepositRule;
    decidedAt?: string;
  };
  messaging: {
    emailConfirmations: boolean;
    smsReminders: boolean;
    diditIdCheckMobile: boolean;
    aiTone: AiTonePreset;
    decidedAt?: string;
  };
  hoursTravel: {
    hoursConfirmed: boolean;
    travelUnder: number;
    travelOver: number;
    decidedAt?: string;
  };
  contactVisibility: {
    showBusinessInstagram: boolean;
    showPersonalInstagram: boolean;
    showPhone: boolean;
    decidedAt?: string;
  };
}

export const DEFAULT_DECISIONS: AppDecisions = {
  logo: {
    brandLogoKey: "faith-studio-signature",
  },
  address: {
    mode: "public",
    studioAddress: `${publishedBusiness.street}, ${publishedBusiness.city}`,
    homeAddress: "",
  },
  payments: {
    depositRequired: true,
    allowPayInFull: true,
    allowSaveCardOnFile: true,
    defaultMode: "deposit",
  },
  tipReview: {
    enabled: true,
    timing: "immediate",
  },
  policies: {
    noticeWindow: "24h",
    gracePeriod: "15m",
    depositRule: "transferable_once",
  },
  messaging: {
    emailConfirmations: true,
    smsReminders: true,
    diditIdCheckMobile: true,
    aiTone: "bubbly_warm",
  },
  hoursTravel: {
    hoursConfirmed: false,
    travelUnder: 20,
    travelOver: 35,
  },
  contactVisibility: {
    showBusinessInstagram: true,
    showPersonalInstagram: true,
    showPhone: true,
  },
};

export function parseDecisions(
  raw: string | undefined | null,
  fallbackLogoKey?: string,
): AppDecisions {
  const saved = parseJson<Partial<Record<DecisionKey, Record<string, unknown>>>>(raw, {});
  const logoSaved = saved.logo ?? {};
  const addressSaved = saved.address ?? {};
  const paymentsSaved = saved.payments ?? {};
  const tipSaved = saved.tipReview ?? {};
  const policiesSaved = saved.policies ?? {};
  const msgSaved = saved.messaging ?? {};
  const htSaved = saved.hoursTravel ?? {};
  const contactSaved = saved.contactVisibility ?? {};

  const num = (v: unknown, def: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 500 ? Math.round(n) : def;
  };

  const str = (v: unknown, def: string) =>
    typeof v === "string" && v.trim() ? v.trim() : def;

  const ts = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

  return {
    logo: {
      brandLogoKey: str(logoSaved.brandLogoKey, fallbackLogoKey || DEFAULT_DECISIONS.logo.brandLogoKey),
      decidedAt: ts(logoSaved.decidedAt),
    },
    address: {
      mode: addressSaved.mode === "private_area" ? "private_area" : "public",
      studioAddress: str(addressSaved.studioAddress, DEFAULT_DECISIONS.address.studioAddress),
      homeAddress: typeof addressSaved.homeAddress === "string" ? addressSaved.homeAddress.trim() : "",
      decidedAt: ts(addressSaved.decidedAt),
    },
    payments: {
      depositRequired: paymentsSaved.depositRequired !== false,
      allowPayInFull: paymentsSaved.allowPayInFull !== false,
      allowSaveCardOnFile: paymentsSaved.allowSaveCardOnFile !== false,
      defaultMode:
        paymentsSaved.defaultMode === "full" || paymentsSaved.defaultMode === "card_on_file"
          ? paymentsSaved.defaultMode
          : "deposit",
      decidedAt: ts(paymentsSaved.decidedAt),
    },
    tipReview: {
      enabled: tipSaved.enabled !== false,
      timing:
        tipSaved.timing === "2_hours" || tipSaved.timing === "next_morning"
          ? tipSaved.timing
          : "immediate",
      decidedAt: ts(tipSaved.decidedAt),
    },
    policies: {
      noticeWindow: policiesSaved.noticeWindow === "48h" ? "48h" : "24h",
      gracePeriod: policiesSaved.gracePeriod === "30m" ? "30m" : "15m",
      depositRule: policiesSaved.depositRule === "non_refundable" ? "non_refundable" : "transferable_once",
      decidedAt: ts(policiesSaved.decidedAt),
    },
    messaging: {
      emailConfirmations: msgSaved.emailConfirmations !== false,
      smsReminders: msgSaved.smsReminders !== false,
      diditIdCheckMobile: msgSaved.diditIdCheckMobile !== false,
      aiTone:
        msgSaved.aiTone === "luxury_minimal" || msgSaved.aiTone === "direct_friendly"
          ? msgSaved.aiTone
          : "bubbly_warm",
      decidedAt: ts(msgSaved.decidedAt),
    },
    hoursTravel: {
      hoursConfirmed: htSaved.hoursConfirmed === true,
      travelUnder: num(htSaved.travelUnder, DEFAULT_DECISIONS.hoursTravel.travelUnder),
      travelOver: num(htSaved.travelOver, DEFAULT_DECISIONS.hoursTravel.travelOver),
      decidedAt: ts(htSaved.decidedAt),
    },
    contactVisibility: {
      showBusinessInstagram: contactSaved.showBusinessInstagram !== false,
      showPersonalInstagram: contactSaved.showPersonalInstagram !== false,
      showPhone: contactSaved.showPhone !== false,
      decidedAt: ts(contactSaved.decidedAt),
    },
  };
}

export function countDecisions(decisions: AppDecisions): {
  decided: number;
  pending: number;
  total: number;
  status: Record<DecisionKey, boolean>;
} {
  const status: Record<DecisionKey, boolean> = {
    logo: Boolean(decisions.logo.decidedAt),
    address: Boolean(decisions.address.decidedAt),
    payments: Boolean(decisions.payments.decidedAt),
    tipReview: Boolean(decisions.tipReview.decidedAt),
    policies: Boolean(decisions.policies.decidedAt),
    messaging: Boolean(decisions.messaging.decidedAt),
    hoursTravel: Boolean(decisions.hoursTravel.decidedAt) || decisions.hoursTravel.hoursConfirmed,
    contactVisibility: Boolean(decisions.contactVisibility.decidedAt),
  };
  const decided = DECISION_KEYS.filter((k) => status[k]).length;
  return {
    decided,
    pending: DECISION_KEYS.length - decided,
    total: DECISION_KEYS.length,
    status,
  };
}
