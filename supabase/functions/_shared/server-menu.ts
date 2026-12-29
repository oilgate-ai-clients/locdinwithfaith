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
