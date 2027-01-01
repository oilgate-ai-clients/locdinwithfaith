import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { readApprovedReviews, readSettings, readSiteImages } from "./api";
import { business as publishedBusiness, type Service } from "./catalog";
import { dbReady, type ReviewRow, subscribeDb } from "./db";
import { type AppDecisions, countDecisions, parseDecisions } from "./decisions";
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

export interface PublicVisibility {
  showAddress: boolean;
  showPhone: boolean;
  showHours: boolean;
  showBusinessInstagram: boolean;
  showPersonalInstagram: boolean;
}

export const DEFAULT_VISIBILITY: PublicVisibility = {
  showAddress: true,
  showPhone: true,
  showHours: true,
  showBusinessInstagram: true,
  showPersonalInstagram: true,
};

export interface AdminNotificationsConfig {
  emailOnNewBooking: boolean;
  smsOnNewBooking: boolean;
  emailOnReview: boolean;
  dailyDigest: boolean;
  notifyEmail: string;
  notifyPhone: string;
}

export const DEFAULT_ADMIN_NOTIFICATIONS: AdminNotificationsConfig = {
  emailOnNewBooking: true,
  smsOnNewBooking: true,
  emailOnReview: true,
  dailyDigest: false,
  notifyEmail: "",
  notifyPhone: publishedBusiness.phone,
};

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
  commVoice: "app_comm_voice_json",
  locationSchedule: "app_location_schedule_json",
  activeLogo: "active_logo",
  brandLogoKey: "brand_logo_key",
  decisions: "app_decisions_json",
  visibility: "app_visibility_json",
  adminNotifications: "app_admin_notifications_json",
  clientPrefs: "app_client_prefs_json",
} as const;

export type DayLocationKind = "studio" | "home";

export interface LocationSchedule {
  studioAddress: string;
  homeAddress: string;
  dayLocations: Record<number, DayLocationKind>;
  /** Real date overrides keyed by YYYY-MM-DD (Phoenix date). */
  dateLocations: Record<string, DayLocationKind>;
}

export const DEFAULT_STUDIO_ADDRESS = `${publishedBusiness.street}, ${publishedBusiness.city}`;

export const DEFAULT_LOCATION_SCHEDULE: LocationSchedule = {
  studioAddress: DEFAULT_STUDIO_ADDRESS,
  homeAddress: "",
  dayLocations: { 0: "studio", 1: "studio", 2: "studio", 3: "studio", 4: "studio", 5: "studio", 6: "studio" },
  dateLocations: {},
};

export function locationScheduleFrom(settings: Record<string, string>): LocationSchedule {
  const saved = parseJson<Partial<LocationSchedule>>(settings[SETTING.locationSchedule], {});
  const dayLocations: Record<number, DayLocationKind> = { ...DEFAULT_LOCATION_SCHEDULE.dayLocations };
  if (saved.dayLocations && typeof saved.dayLocations === "object") {
    for (let d = 0; d < 7; d++) {
      const v = (saved.dayLocations as Record<string, unknown>)[String(d)];
      if (v === "home" || v === "studio") dayLocations[d] = v;
    }
  }
  const dateLocations: Record<string, DayLocationKind> = {};
  if (saved.dateLocations && typeof saved.dateLocations === "object") {
    for (const [k, v] of Object.entries(saved.dateLocations)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && (v === "home" || v === "studio")) {
        dateLocations[k] = v;
      }
    }
  }
  return {
    studioAddress: typeof saved.studioAddress === "string" && saved.studioAddress.trim() ? saved.studioAddress.trim() : DEFAULT_STUDIO_ADDRESS,
    homeAddress: typeof saved.homeAddress === "string" ? saved.homeAddress.trim() : "",
    dayLocations,
    dateLocations,
  };
}

export { locationForDate } from "./location-schedule";

export const PAYMENT_METHODS = ["Visa", "Mastercard", "American Express", "Apple Pay", "Google Pay", "Cash App Pay", "PayPal", "Venmo", "Zelle"] as const;
export const PORTFOLIO_PREFIX = "portfolio-";

export function businessFrom(settings: Record<string, string>): Business {
  const base: Business = {
    name: publishedBusiness.name,
    street: publishedBusiness.street,
    city: publishedBusiness.city,
    phone: publishedBusiness.phone,
    instagram: publishedBusiness.instagram,
    personalInstagram: publishedBusiness.personalInstagram,
  };
  const saved = parseJson<Partial<Business>>(settings[SETTING.business], {});
  for (const key of Object.keys(base) as (keyof Business)[]) {
    const value = saved[key];
    if (typeof value === "string" && value.trim()) base[key] = value.trim();
  }
  return base;
}

export function visibilityFrom(settings: Record<string, string>): PublicVisibility {
  const saved = parseJson<Partial<PublicVisibility>>(settings[SETTING.visibility], {});
  return {
    showAddress: saved.showAddress !== false,
    showPhone: saved.showPhone !== false,
    showHours: saved.showHours !== false,
    showBusinessInstagram: saved.showBusinessInstagram !== false,
    showPersonalInstagram: saved.showPersonalInstagram !== false,
  };
}

export function adminNotificationsFrom(settings: Record<string, string>): AdminNotificationsConfig {
  const saved = parseJson<Partial<AdminNotificationsConfig>>(settings[SETTING.adminNotifications], {});
  return {
    emailOnNewBooking: saved.emailOnNewBooking !== false,
    smsOnNewBooking: saved.smsOnNewBooking !== false,
    emailOnReview: saved.emailOnReview !== false,
    dailyDigest: saved.dailyDigest === true,
    notifyEmail: typeof saved.notifyEmail === "string" ? saved.notifyEmail.trim() : "",
    notifyPhone: typeof saved.notifyPhone === "string" && saved.notifyPhone.trim() ? saved.notifyPhone.trim() : publishedBusiness.phone,
  };
}

export function paymentsFrom(settings: Record<string, string>): string[] {
  const saved = parseJson<string[] | null>(settings[SETTING.payments], null);
  return Array.isArray(saved) ? PAYMENT_METHODS.filter((m) => saved.includes(m)) : [...PAYMENT_METHODS];
}

/**
 * The portfolio as visitors see it: merges metadata from `app_portfolio_json` with ALL rows in `site_images`
 * (including legacy slots like `gallery-1`, `hero`, `svc-*` as well as `portfolio-*`).
 */
export function portfolioFrom(settings: Record<string, string>, images: { slot: string; url: string }[]): PortfolioPhoto[] {
  const saved = parseJson<PortfolioPhoto[]>(settings[SETTING.portfolio], []);
  const meta = Array.isArray(saved) ? saved.filter((p) => p && typeof p.slot === "string") : [];
  const live = new Map(images.filter((i) => i && i.slot && i.url).map((i) => [i.slot, i.url]));
  const known = meta.map((p) => ({
    ...p,
    url: live.get(p.slot) ?? p.url,
    hidden: live.size > 0 ? p.hidden || (!live.has(p.slot) && !p.url) : p.hidden,
  }));
  const unlisted = [...live.entries()]
    .filter(([slot]) => !meta.some((p) => p.slot === slot))
    .map(([slot, url]): PortfolioPhoto => ({
      slot,
      url,
      caption: slot.replace(/[-_]/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()),
      service: "",
      instagram: "",
      featured: false,
      hidden: false,
      aspect: 0.8,
    }));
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
  visibility: PublicVisibility;
  activeLogo: string;
  decisions: AppDecisions;
  pendingDecisionsCount: number;
  payments: string[];
  portfolio: PortfolioPhoto[];
  reviews: ReviewRow[];
  reviewMeta: ReviewMeta;
  loading: boolean;
  failed: boolean;
  settingsError: boolean;
  imagesError: boolean;
  reviewsError: boolean;
  /** Reads the studio's settings again, after an admin saved a change. */
  reload: () => void;
}

interface StudioFetchStatus {
  loading: boolean;
  settingsError: boolean;
  imagesError: boolean;
  reviewsError: boolean;
}

function build(
  settings: Record<string, string>,
  images: { slot: string; url: string }[],
  reviews: ReviewRow[],
  reload: () => void,
  status: StudioFetchStatus,
): Studio {
  const menu = buildMenu(parseSavedServices(settings[SETTING.services]), settings);
  const week = parseHours(settings[SETTING.hours]);
  const explicitLogo = (settings[SETTING.brandLogoKey] ?? "").trim() || (settings[SETTING.activeLogo] ?? "").trim();
  const decisions = parseDecisions(settings[SETTING.decisions], explicitLogo || undefined);
  const { pending } = countDecisions(decisions);
  return {
    settings,
    menu,
    services: liveServices(menu),
    week,
    hoursLines: hoursSummary(week),
    rules: parseRules(settings[SETTING.rules]),
    locationSchedule: locationScheduleFrom(settings),
    business: businessFrom(settings),
    visibility: visibilityFrom(settings),
    activeLogo: explicitLogo || decisions.logo.brandLogoKey || "faith-studio-signature",
    decisions,
    pendingDecisionsCount: pending,
    payments: paymentsFrom(settings),
    portfolio: portfolioFrom(settings, images),
    reviews,
    reviewMeta: parseJson<ReviewMeta>(settings[SETTING.reviewMeta], {}),
    loading: status.loading,
    failed: status.settingsError || status.imagesError || status.reviewsError,
    settingsError: status.settingsError,
    imagesError: status.imagesError,
    reviewsError: status.reviewsError,
    reload,
  };
}

const DEFAULT_FETCH_STATUS: StudioFetchStatus = {
  loading: false,
  settingsError: false,
  imagesError: false,
  reviewsError: false,
};

const StudioContext = createContext<Studio>(build({}, [], [], () => undefined, DEFAULT_FETCH_STATUS));

/** The studio as it is saved right now. Until it has been read, and wherever it cannot be, the published menu and hours stand. */
export function StudioProvider({ children }: { children: ReactNode }) {
  const ready = useSyncExternalStore(subscribeDb, dbReady, dbReady);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [images, setImages] = useState<{ slot: string; url: string }[]>([]);
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [loading, setLoading] = useState(ready);
  const [settingsError, setSettingsError] = useState(false);
  const [imagesError, setImagesError] = useState(false);
  const [reviewsError, setReviewsError] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    setLoading(true);
    Promise.allSettled([readSettings(), readSiteImages(), readApprovedReviews()]).then(([settingsRes, imagesRes, reviewsRes]) => {
      if (!live) return;
      if (settingsRes.status === "fulfilled") {
        setSettings(settingsRes.value);
        setSettingsError(false);
      } else {
        setSettingsError(true);
      }
      if (imagesRes.status === "fulfilled") {
        setImages(imagesRes.value);
        setImagesError(false);
      } else {
        setImagesError(true);
      }
      if (reviewsRes.status === "fulfilled") {
        setReviews(reviewsRes.value);
        setReviewsError(false);
      } else {
        setReviewsError(true);
      }
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [ready, version]);

  const value = useMemo(
    () => build(settings, images, reviews, reload, { loading, settingsError, imagesError, reviewsError }),
    [settings, images, reviews, reload, loading, settingsError, imagesError, reviewsError],
  );
  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio(): Studio {
  return useContext(StudioContext);
}
