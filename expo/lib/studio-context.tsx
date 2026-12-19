import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { readApprovedReviews, readSettings, readSiteImages } from "./api";
import { business as publishedBusiness, type Service } from "./catalog";
import { dbReady, type ReviewRow, subscribeDb } from "./db";
import { type BookingRules, buildMenu, hoursSummary, liveServices, type MenuEntry, parseHours, parseJson, parseRules, parseSavedServices, type WeekHours } from "./studio";

export interface Business {
  name: string;
  street: string;
  city: string;
  phone: string;
  instagram: string;
  personalInstagram: string;
}

export interface PortfolioPhoto {
  /** The site_images slot that holds the photo. */
  slot: string;
  url: string;
  caption: string;
  /** Service key booking opens with, or "" for none. */
  service: string;
  /** This photo's own Instagram post, or "" for the business profile. */
  instagram: string;
  featured: boolean;
  hidden: boolean;
  /** Width over height. */
  aspect: number;
}

export type ReviewMeta = Record<string, { featured?: boolean; reply?: string } | undefined>;

export const SETTING = {
  services: "services_json",
  hours: "studio_hours_json",
  rules: "app_booking_rules_json",
  business: "app_business_json",
  payments: "app_payment_methods_json",
  portfolio: "app_portfolio_json",
  reviewMeta: "app_review_meta_json",
  outcomes: "app_booking_outcomes_json",
  stylistNotes: "app_stylist_notes_json",
  templates: "app_templates_json",
  locationSchedule: "app_location_schedule_json",
} as const;

export type DayLocationKind = "studio" | "home";
export interface LocationSchedule { homeAddress: string; dayLocations: Record<number, DayLocationKind>; }
export const DEFAULT_LOCATION_SCHEDULE: LocationSchedule = { homeAddress: "", dayLocations: { 0: "studio", 1: "studio", 2: "studio", 3: "studio", 4: "studio", 5: "studio", 6: "studio" } };
export function locationScheduleFrom(settings: Record<string, string>): LocationSchedule {
  const saved = parseJson<Partial<LocationSchedule>>(settings[SETTING.locationSchedule], {});
  const dayLocations: Record<number, DayLocationKind> = { ...DEFAULT_LOCATION_SCHEDULE.dayLocations };
  if (saved.dayLocations && typeof saved.dayLocations === "object") {
    for (let d = 0; d < 7; d++) { const v = (saved.dayLocations as Record<string, unknown>)[String(d)]; if (v === "home" || v === "studio") dayLocations[d] = v; }
  }
  return { homeAddress: typeof saved.homeAddress === "string" ? saved.homeAddress.trim() : "", dayLocations };
}

export const PAYMENT_METHODS = ["Visa", "Mastercard", "American Express", "Apple Pay", "Google Pay", "Cash App Pay", "PayPal", "Venmo", "Zelle"] as const;
export const PORTFOLIO_PREFIX = "portfolio-";

export function businessFrom(settings: Record<string, string>): Business {
  const base: Business = { name: publishedBusiness.name, street: publishedBusiness.street, city: publishedBusiness.city, phone: publishedBusiness.phone, instagram: publishedBusiness.instagram, personalInstagram: publishedBusiness.personalInstagram };
  const saved = parseJson<Partial<Business>>(settings[SETTING.business], {});
  for (const key of Object.keys(base) as (keyof Business)[]) {
    const value = saved[key];
    if (typeof value === "string" && value.trim()) base[key] = value.trim();
  }
  return base;
}

export function paymentsFrom(settings: Record<string, string>): string[] {
  const saved = parseJson<string[] | null>(settings[SETTING.payments], null);
  return Array.isArray(saved) ? PAYMENT_METHODS.filter((m) => saved.includes(m)) : [...PAYMENT_METHODS];
}

/** The portfolio as visitors see it: every photo in site_images that is not hidden, in Faith's order when it can be read. */
export function portfolioFrom(settings: Record<string, string>, images: { slot: string; url: string }[]): PortfolioPhoto[] {
  const saved = parseJson<PortfolioPhoto[]>(settings[SETTING.portfolio], []);
  const meta = Array.isArray(saved) ? saved.filter((p) => p && typeof p.slot === "string") : [];
  const live = new Map(images.filter((i) => i.slot.startsWith(PORTFOLIO_PREFIX)).map((i) => [i.slot, i.url]));
  const known = meta.map((p) => ({ ...p, url: live.get(p.slot) ?? p.url, hidden: p.hidden || !live.has(p.slot) }));
  const unlisted = [...live.entries()].filter(([slot]) => !meta.some((p) => p.slot === slot)).map(([slot, url]): PortfolioPhoto => ({ slot, url, caption: "", service: "", instagram: "", featured: false, hidden: false, aspect: 0.8 }));
  return [...known, ...unlisted];
}

interface Studio {
  settings: Record<string, string>;
  menu: MenuEntry[];
  /** What can be booked, priced from the live menu. */
  services: Service[];
  week: WeekHours;
  hoursLines: { days: string; time: string }[];
  rules: BookingRules;
  locationSchedule: LocationSchedule;
  business: Business;
  payments: string[];
  portfolio: PortfolioPhoto[];
  reviews: ReviewRow[];
  reviewMeta: ReviewMeta;
  /** Reads the studio's settings again, after an admin saved a change. */
  reload: () => void;
}

function build(settings: Record<string, string>, images: { slot: string; url: string }[], reviews: ReviewRow[], reload: () => void): Studio {
  const menu = buildMenu(parseSavedServices(settings[SETTING.services]), settings);
  const week = parseHours(settings[SETTING.hours]);
  return {
    settings,
    menu,
    services: liveServices(menu),
    week,
    hoursLines: hoursSummary(week),
    rules: parseRules(settings[SETTING.rules]),
    locationSchedule: locationScheduleFrom(settings),
    business: businessFrom(settings),
    payments: paymentsFrom(settings),
    portfolio: portfolioFrom(settings, images),
    reviews,
    reviewMeta: parseJson<ReviewMeta>(settings[SETTING.reviewMeta], {}),
    reload,
  };
}

const StudioContext = createContext<Studio>(build({}, [], [], () => undefined));

/** The studio as it is saved right now. Until it has been read, and wherever it cannot be, the published menu and hours stand. */
export function StudioProvider({ children }: { children: ReactNode }) {
  const ready = useSyncExternalStore(subscribeDb, dbReady, dbReady);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [images, setImages] = useState<{ slot: string; url: string }[]>([]);
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    readSettings().then((s) => live && setSettings(s)).catch(() => undefined);
    readSiteImages().then((i) => live && setImages(i)).catch(() => undefined);
    readApprovedReviews().then((r) => live && setReviews(r)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ready, version]);

  const value = useMemo(() => build(settings, images, reviews, reload), [settings, images, reviews, reload]);
  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio(): Studio {
  return useContext(StudioContext);
}
