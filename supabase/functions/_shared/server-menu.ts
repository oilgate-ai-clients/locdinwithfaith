// The published menu as the checkout server prices it. A snapshot of expo/lib/catalog.ts so the edge function does
// not depend on app code; expo/lib/checkout-guard.test.ts fails if the two ever drift apart.
// exactPrice undefined = an estimate that only Faith can finalize (loc count, "from", consultation).

import type { ServerAddOn, ServerService } from "./checkout-guard.ts";

const RETWIST_ADD_ONS: ServerAddOn[] = [
  { name: "Wash", price: 15 },
  { name: "Detox", price: 20 },
  { name: "Attachment", price: 10 },
];
const REATTACH_ADD_ONS: ServerAddOn[] = [
  { name: "Wash", price: 15, replaces: ["Wash + Style"] },
  { name: "Style", price: 25, replaces: ["Wash + Style"] },
  { name: "Wash + Style", price: 35, replaces: ["Wash", "Style"] },
  { name: "Preparation", price: 100 },
];

export const SERVER_MENU: ServerService[] = [
  { key: "retwist", name: "Retwist + Style", exactPrice: 70, minPrice: 70, deposit: 20, depositSetting: "deposit_retwist", addOns: RETWIST_ADD_ONS },
  { key: "all3", name: "All 3 (Best Value)", exactPrice: 85, minPrice: 85, deposit: 20, depositSetting: "deposit_all3", addOns: [] },
  { key: "treatment:hotoil", name: "Treatments · Hot oil", exactPrice: 30, minPrice: 30, deposit: 20, depositSetting: "deposit_retwist", addOns: [] },
  { key: "treatment:massage", name: "Treatments · Facial / scalp massage", exactPrice: 55, minPrice: 55, deposit: 20, depositSetting: "deposit_retwist", addOns: [] },
  { key: "treatment:deep", name: "Treatments · Deep conditioning", exactPrice: 70, minPrice: 70, deposit: 20, depositSetting: "deposit_retwist", addOns: [] },
  { key: "reattach:1-5", name: "Loc Reattachments · 1–5 locs", exactPrice: undefined, minPrice: 10, deposit: 50, depositSetting: "deposit_reattach", addOns: REATTACH_ADD_ONS },
  { key: "reattach:6-10", name: "Loc Reattachments · 6–10 locs", exactPrice: undefined, minPrice: 48, deposit: 50, depositSetting: "deposit_reattach", addOns: REATTACH_ADD_ONS },
  { key: "reattach:11-20", name: "Loc Reattachments · 11–20 locs", exactPrice: undefined, minPrice: 100, deposit: 50, depositSetting: "deposit_reattach", addOns: REATTACH_ADD_ONS },
  { key: "reattach:21+", name: "Loc Reattachments · 21+ locs", exactPrice: undefined, minPrice: 150, deposit: 50, depositSetting: "deposit_reattach", addOns: REATTACH_ADD_ONS },
  {
    key: "fullhead",
    name: "Full-Head Reattachment",
    exactPrice: undefined,
    minPrice: 250,
    deposit: 50,
    depositSetting: "deposit_reattach",
    addOns: [
      { name: "Style", price: 25 },
      { name: "Preparation", price: 100 },
    ],
  },
];

interface SavedServiceOverride {
  key: string;
  name?: string;
  price?: string;
  deposit?: number | string;
  active?: boolean;
}

const CUSTOM_SERVICE_KEY = /^custom-[a-z0-9]{3,16}$/;

/** Match expo/lib/studio.ts parsePrice: first dollar amount or bare number. */
function parsePriceText(text: string): number | undefined {
  const m = /\$\s*(\d+(?:\.\d+)?)/.exec(text) ?? /^\s*(\d+(?:\.\d+)?)\s*$/.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** Match expo/lib/pricing.ts priceTextIsVariable: range, open-ended, or non-dollar text. */
function priceTextIsVariable(text: string): boolean {
  return /\+|from|starting|per\b|\/|–|-|varies|by\b|count|quote|consult/i.test(text) || !/\$\s*\d/.test(text);
}

function parseSavedServicesJson(raw: string | undefined | null): SavedServiceOverride[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedServiceOverride =>
        Boolean(item) && typeof item === "object" && typeof (item as SavedServiceOverride).key === "string",
    );
  } catch {
    return [];
  }
}

function parseOptionalDeposit(value: number | string | undefined | null): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function resolveDeposit(
  entry: ServerService,
  savedDeposit: number | undefined,
  settings: Record<string, string | undefined> | undefined,
): { deposit: number; depositSetting?: string } {
  if (savedDeposit !== undefined) {
    // Explicit deposit in services_json takes precedence over legacy deposit_* keys.
    return { deposit: savedDeposit };
  }
  const fromLegacy = entry.depositSetting ? Number(settings?.[entry.depositSetting]) : NaN;
  if (Number.isFinite(fromLegacy) && fromLegacy > 0) {
    return { deposit: fromLegacy, depositSetting: entry.depositSetting };
  }
  return { deposit: entry.deposit, depositSetting: entry.depositSetting };
}

/**
 * Pure merge of site_settings.services_json (and legacy deposit_* fallbacks) on top of SERVER_MENU.
 * Mirrors expo/lib/studio.ts and expo/lib/pricing.ts with zero network, Deno, or Node dependencies.
 */
export function buildEffectiveServerMenu(
  baseMenu: ServerService[],
  settings?: Record<string, string | undefined>,
): ServerService[] {
  const saved = parseSavedServicesJson(settings?.services_json);
  const byKey = new Map(saved.map((item) => [item.key, item]));
  const effective: ServerService[] = [];

  for (const entry of baseMenu) {
    const colonIdx = entry.key.indexOf(":");
    const isChoiceEntry = colonIdx !== -1;
    const parentKey = isChoiceEntry ? entry.key.slice(0, colonIdx) : entry.key;
    const sv = byKey.get(parentKey);

    if (sv?.active === false) continue;

    const savedName = typeof sv?.name === "string" ? sv.name.trim() : "";
    let name = entry.name;
    if (savedName) {
      if (isChoiceEntry) {
        const dotIdx = entry.name.indexOf(" · ");
        name = dotIdx !== -1 ? `${savedName}${entry.name.slice(dotIdx)}` : savedName;
      } else {
        name = savedName;
      }
    }

    let minPrice = entry.minPrice;
    let exactPrice = entry.exactPrice;
    if (!isChoiceEntry && typeof sv?.price === "string") {
      const parsed = parsePriceText(sv.price);
      if (parsed !== undefined) minPrice = parsed;
      exactPrice = entry.exactPrice === undefined || priceTextIsVariable(sv.price) ? undefined : minPrice;
    }

    const { deposit, depositSetting } = resolveDeposit(entry, parseOptionalDeposit(sv?.deposit), settings);
    const merged: ServerService = {
      key: entry.key,
      name,
      exactPrice,
      minPrice,
      deposit,
      addOns: entry.addOns,
    };
    if (depositSetting !== undefined) merged.depositSetting = depositSetting;
    effective.push(merged);
  }

  for (const sv of byKey.values()) {
    if (!CUSTOM_SERVICE_KEY.test(sv.key) || sv.active === false) continue;
    const name = (typeof sv.name === "string" ? sv.name.trim() : "") || "New service";
    const priceText = typeof sv.price === "string" ? sv.price : "";
    const parsedPrice = parsePriceText(priceText);
    const minPrice = parsedPrice ?? 0;
    const exactPrice = parsedPrice === undefined || priceTextIsVariable(priceText) ? undefined : minPrice;
    const deposit = parseOptionalDeposit(sv.deposit) ?? 20;
    effective.push({
      key: sv.key,
      name,
      exactPrice,
      minPrice,
      deposit,
      addOns: [],
    });
  }

  return effective;
}
