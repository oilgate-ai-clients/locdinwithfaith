// Faith's published business facts and menu. Her saved menu, order and hours (lib/studio.ts) are laid over these.

export const business = {
  name: "Loc'd In with Faith",
  owner: "Faith Cordero",
  street: "17 West Vernon Avenue",
  city: "Phoenix, AZ 85003",
  phone: "(480) 806-7675",
  phoneDial: "+14808067675",
  instagram: "locd.inwithfaith",
  personalInstagram: "faith.cordero22",
  mapsUrl: "https://www.google.com/maps/search/?api=1&query=17+West+Vernon+Avenue+Phoenix+AZ+85003",
} as const;

export const hoursLines = [
  { days: "Mon, Wed, Fri–Sun", time: "8 AM–11:30 PM" },
  { days: "Thu", time: "8 AM–11:45 PM" },
  { days: "Tue", time: "11 PM–11:30 PM" },
] as const;

/** Open and close in minutes after midnight, Phoenix time, by weekday (0 = Sunday). */
export const weeklyHours: Record<number, { open: number; close: number }> = {
  0: { open: 480, close: 1410 },
  1: { open: 480, close: 1410 },
  2: { open: 1380, close: 1410 },
  3: { open: 480, close: 1410 },
  4: { open: 480, close: 1425 },
  5: { open: 480, close: 1410 },
  6: { open: 480, close: 1410 },
};

export type ServiceKey = "retwist" | "all3" | "reattach" | "fullhead" | "treatment" | "mobile";

export interface Choice {
  key: string;
  name: string;
  detail: string;
  /** What the estimate starts from. */
  price: number;
  minutes: number;
  /** The final price can be higher. */
  from: boolean;
  /**
   * A per-loc tier: the loc count range it covers and the rate per loc. The estimate then runs from the lowest count
   * to the highest count at that rate; Faith confirms the actual count, so it is never an exact price.
   */
  perUnit?: { rate: number; minCount: number; maxCount: number };
}

export interface AddOn {
  key: string;
  name: string;
  price: number;
  /** Time reserved on the calendar. */
  minutes: number;
  detail: string;
  /** Add-ons this one replaces when picked. */
  replaces?: string[];
}

export interface Service {
  /** One of the six published keys, or "custom-…" for a service Faith added. */
  key: string;
  name: string;
  /** Price as shown on the menu. */
  price: string;
  duration: string;
  deposit: number;
  desc: string;
  basePrice: number;
  baseMinutes: number;
  from: boolean;
  choiceLabel?: string;
  choices?: Choice[];
  addOns: AddOn[];
  photosRequired: boolean;
}

export const services: Service[] = [
  {
    key: "retwist",
    name: "Retwist + Style",
    price: "$70",
    duration: "2 hr",
    deposit: 20,
    desc: "Fresh retwist with neat parting and a finished style.",
    basePrice: 70,
    baseMinutes: 120,
    from: false,
    addOns: [
      { key: "wash", name: "Wash", price: 15, minutes: 15, detail: "+15 min" },
      { key: "detox", name: "Detox", price: 20, minutes: 30, detail: "+30 min" },
      // The calendar reserves 15 minutes for it, so the customer label says so (see addOnDetail in pricing.ts, which
      // derives every add-on's time label from these minutes).
      { key: "attachment", name: "Attachment", price: 10, minutes: 15, detail: "+15 min" },
    ],
    photosRequired: false,
  },
  {
    key: "reattach",
    name: "Loc Reattachments",
    // Tier-dependent: $10 per loc for 1–5, $8 per loc for 6–10, then starting prices. One "From $10/loc" headline
    // contradicted the $8 tier, so the headline names the rule instead of a single rate.
    price: "By loc count",
    duration: "Up to 4 hr",
    deposit: 50,
    desc: "Final price depends on loc count, size and condition.",
    basePrice: 0,
    baseMinutes: 240,
    from: true,
    choiceLabel: "How many locs?",
    choices: [
      { key: "1-5", name: "1–5 locs", detail: "$10 per loc", price: 10, minutes: 0, from: true, perUnit: { rate: 10, minCount: 1, maxCount: 5 } },
      { key: "6-10", name: "6–10 locs", detail: "$8 per loc", price: 48, minutes: 0, from: true, perUnit: { rate: 8, minCount: 6, maxCount: 10 } },
      { key: "11-20", name: "11–20 locs", detail: "Starting at $100", price: 100, minutes: 0, from: true },
      { key: "21+", name: "21+ locs", detail: "Starting at $150", price: 150, minutes: 0, from: true },
    ],
    addOns: [
      { key: "wash", name: "Wash", price: 15, minutes: 0, detail: "", replaces: ["washstyle"] },
      { key: "style", name: "Style", price: 25, minutes: 0, detail: "", replaces: ["washstyle"] },
      { key: "washstyle", name: "Wash + Style", price: 35, minutes: 0, detail: "", replaces: ["wash", "style"] },
      { key: "prep", name: "Preparation", price: 100, minutes: 120, detail: "+2 hr, if locs are unprepared" },
    ],
    photosRequired: true,
  },
  {
    key: "fullhead",
    name: "Full-Head Reattachment",
    price: "From $250",
    duration: "Up to 4 hr",
    deposit: 50,
    desc: "Wash included. Consultation photos required.",
    basePrice: 250,
    baseMinutes: 240,
    from: true,
    addOns: [
      { key: "style", name: "Style", price: 25, minutes: 0, detail: "" },
      { key: "prep", name: "Preparation", price: 100, minutes: 120, detail: "+2 hr, if locs are unprepared" },
    ],
    photosRequired: true,
  },
  {
    key: "treatment",
    name: "Treatments",
    price: "$30+",
    duration: "15–45 min",
    deposit: 20,
    desc: "On its own or added to any loc service.",
    basePrice: 0,
    baseMinutes: 0,
    from: false,
    choiceLabel: "Which treatment?",
    choices: [
      { key: "hotoil", name: "Hot oil", detail: "15 min", price: 30, minutes: 15, from: false },
      { key: "massage", name: "Facial / scalp massage", detail: "35 min", price: 55, minutes: 35, from: false },
      { key: "deep", name: "Deep conditioning", detail: "45 min", price: 70, minutes: 45, from: false },
    ],
    addOns: [],
    photosRequired: false,
  },
  {
    key: "mobile",
    name: "Mobile Visit",
    price: "+$20 / +$35",
    duration: "Varies",
    deposit: 20,
    desc: "Faith comes to you across the Phoenix metro area. +$20 under 30 minutes away, +$35 for 30 minutes or more.",
    basePrice: 0,
    baseMinutes: 0,
    from: false,
    addOns: [],
    photosRequired: false,
  },
  {
    key: "all3",
    name: "All 3 (Best Value)",
    price: "$85",
    duration: "About 2 hr 15 min",
    deposit: 20,
    desc: "Shampoo & wash, retwist, style and a hot towel facial.",
    basePrice: 85,
    baseMinutes: 135,
    from: false,
    addOns: [],
    photosRequired: false,
  },
];

/** What can be picked in booking: Mobile Visit is chosen under Location, not as a service. */
export const bookableServices = services.filter((s) => s.key !== "mobile");

export function findService(key: string | undefined, list: Service[] = bookableServices): Service | undefined {
  return list.find((s) => s.key === key && s.key !== "mobile");
}
