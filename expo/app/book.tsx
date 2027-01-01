import { randomUUID } from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { contact, Hairline, PaymentMarks, PillButton } from "@/components/brand";
import { Toggle } from "@/components/native";
import { TopBar } from "@/components/top-bar";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { checkBookingPaymentStatus, createBooking, generateBookingAccessToken, plainError, readBusy, readMyProfile, sendBookingNotification, startBookingCheckout } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  appointmentLabel,
  type AvailabilityState,
  type AvailabilityStatus,
  availableSlotsForDay,
  bookingDays,
  type Busy,
  dayParts,
  partOfDay,
  phoenixInstant,
  resolveDayAvailability,
  timeLabel,
} from "@/lib/availability";
import { bookingNote, serviceLine } from "@/lib/bookings";
import { findService } from "@/lib/catalog";
import {
  clearGuestBookingToken,
  pollCheckoutReturn,
  readGuestBookingToken,
  saveGuestBookingToken,
  type CheckoutReturnState,
} from "@/lib/checkout-return";
import { getGuestTokenStorage } from "@/lib/guest-token-storage";
import { tick } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { addOnDetail, bundleSuggestion, checkoutRoutes, depositNoticeFor, durationLabel, lineLabel, money, quote, rangeLabel, toggleAddOn, totalLabel, travelFee, type Location } from "@/lib/pricing";
import { type DriveEstimate, estimateKey, replyStillCurrent, safeTravelError, tierFromEstimate, travelPlan } from "@/lib/travel";
import { locationForDate, useStudio } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

interface TurnstileApi {
  render: (
    container: unknown,
    options: {
      sitekey: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
}

declare const window:
  | {
      location: { origin: string; assign: (url: string) => void };
      turnstile?: TurnstileApi;
    }
  | undefined;

declare const document:
  | {
      querySelector: (selector: string) => { addEventListener: (event: string, cb: () => void, opts?: { once?: boolean }) => void } | null;
      createElement: (tag: string) => {
        src: string;
        async: boolean;
        defer: boolean;
        dataset: Record<string, string>;
        addEventListener: (event: string, cb: () => void, opts?: { once?: boolean }) => void;
      };
      head: { appendChild: (node: unknown) => void };
    }
  | undefined;

const TURNSTILE_SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const STEPS = ["Location", "Services", "Date & Time", "Checkout"] as const;
const PROGRESS_HEIGHT = 56;

type PaymentChoice = "deposit" | "full";

/** One selectable option: a radio or a checkbox row in a card box, pink when picked. */
function Option({
  title,
  detail,
  trailing,
  selected,
  multiple = false,
  onPress,
}: {
  title: string;
  detail?: string;
  trailing?: string;
  selected: boolean;
  multiple?: boolean;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole={multiple ? "checkbox" : "radio"}
      aria-checked={selected}
      accessibilityLabel={[title, detail, trailing].filter(Boolean).join(", ")}
      onPress={() => {
        tick();
        onPress();
      }}
      className={cn(
        "min-h-[56px] flex-row items-center gap-item rounded-card border-hairline bg-card px-inset py-item active:opacity-70",
        selected ? "border-primary" : "border-foreground/15",
      )}
    >
      <View className={cn("h-[22px] w-[22px] items-center justify-center border-[1.5px]", multiple ? "rounded-[6px]" : "rounded-full", selected ? "border-primary bg-primary" : "border-foreground/40")}>
        {selected ? <SymbolView {...symbolProps("checkmark")} size={13} tintColor={colors.primaryForeground} /> : null}
      </View>
      <View className="flex-1">
        <Text className="font-body-semibold text-base text-card-foreground">{title}</Text>
        {detail ? <Text className="text-[13px] leading-[18px] text-muted-foreground">{detail}</Text> : null}
      </View>
      {trailing ? <Text className="font-body-semibold text-base text-card-foreground">{trailing}</Text> : null}
    </Pressable>
  );
}

function StepHeading({ number, title }: { number: number; title: string }) {
  return (
    <Text accessibilityRole="header" className="font-display text-[28px] leading-[34px] text-foreground">
      {number}. {title}
    </Text>
  );
}

function Problem({ children }: { children?: string }) {
  const colors = useThemeColors();
  if (!children) return null;
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="assertive" className="flex-row items-start gap-[6px]">
      <SymbolView {...symbolProps("exclamationmark.triangle.fill")} size={15} tintColor={colors.primary} style={{ marginTop: 1 }} />
      <Text className="flex-1 font-body-medium text-[13px] leading-[18px] text-primary">{children}</Text>
    </View>
  );
}

function SummaryRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <View className="min-h-[36px] min-w-0 flex-row items-center justify-between gap-item py-inline">
      <Text className={cn("min-w-0 shrink text-[15px] text-card-foreground", strong && "font-body-semibold text-base")}>{label}</Text>
      <Text
        className={cn("min-w-0 flex-1 shrink text-right text-[15px] leading-[21px] text-card-foreground", strong ? "font-body-bold text-base" : "font-body-medium")}
        style={Platform.OS === "web" ? ({ overflowWrap: "anywhere", wordBreak: "break-word" } as never) : undefined}
      >
        {value}
      </Text>
    </View>
  );
}

export default function BookScreen() {
  const params = useLocalSearchParams<{ service?: string; location?: string; checkout?: string; booking?: string; from?: string }>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compactSteps = width < 520;
  const colors = useThemeColors();
  const studio = useStudio();
  const auth = useAuth();
  const { business, rules, week, locationSchedule } = studio;
  // Mobile Visit is chosen under Location, never as a service.
  const bookable = useMemo(() => studio.services.filter((s) => s.key !== "mobile"), [studio.services]);
  const mobileOffered = studio.menu.find((m) => m.key === "mobile")?.active !== false;
  const scroll = useRef<ScrollViewInstance>(null);
  const offsets = useRef<number[]>([0, 0, 0, 0]);
  const [step, setStep] = useState(0);

  // A generic "Book" entry chooses nothing for the customer. Only a deliberately labeled shortcut (e.g. "Book a mobile
  // visit") opens on a location; a gallery photo or "Book with Faith" leaves Studio/Mobile for the customer to pick.
  const [location, setLocation] = useState<Location | undefined>(
    params.location === "mobile" ? "mobile" : params.location === "studio" ? "studio" : undefined,
  );
  const [address, setAddress] = useState("");
  const [estimate, setEstimate] = useState<DriveEstimate>({ status: "idle" });
  const estimateSeq = useRef(0);
  const nameRef = useRef<TextInputInstance>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const phoneRef = useRef<TextInputInstance>(null);

  // Only an explicit service link (a menu card, "Book a Retwist", a tagged photo, a rebook) preselects a service. A
  // generic entry never silently picks the first service on the menu.
  const [serviceKey, setServiceKey] = useState<string | undefined>(findService(params.service, bookable)?.key);
  const servicePicked = useRef(false);
  const [choiceKey, setChoiceKey] = useState<string | undefined>();
  const [addOnKeys, setAddOnKeys] = useState<string[]>([]);

  const [now, setNow] = useState(() => Date.now());
  const [dayKey, setDayKey] = useState<string | undefined>();
  const [slot, setSlot] = useState<number | undefined>();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [emailUpdates, setEmailUpdates] = useState(true);
  const [smsUpdates, setSmsUpdates] = useState(false);

  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>("deposit");
  const [saveCardOnFile, setSaveCardOnFile] = useState(false);

  const [checked, setChecked] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [sent, setSent] = useState<"no" | "sending" | "sent" | "previewed">("no");
  const [checkoutNote, setCheckoutNote] = useState<string | undefined>();
  const [sendProblem, setSendProblem] = useState<string | undefined>();
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>();
  const turnstileRef = useRef<unknown>(null);
  const previewed = sent === "sent" || sent === "previewed";
  const [formHeight, setFormHeight] = useState(0);
  const [busy, setBusy] = useState<Busy[]>([]);
  const [busyStatus, setBusyStatus] = useState<AvailabilityStatus>(() => (auth.available ? "loading" : "ready"));
  const [busyRetry, setBusyRetry] = useState(0);
  const [checkoutReturnState, setCheckoutReturnState] = useState<CheckoutReturnState>(() =>
    params.checkout === "success" ? "checking" : "idle",
  );

  // Verify Stripe Checkout return server-side instead of trusting ?checkout=success alone.
  useEffect(() => {
    if (params.checkout !== "success") {
      setCheckoutReturnState("idle");
      return;
    }
    const bookingParam = typeof params.booking === "string" ? params.booking.trim() : "";
    if (!auth.available) {
      setCheckoutReturnState("unverified");
      return;
    }
    let cancelled = false;
    const storage = getGuestTokenStorage();
    const guestToken = bookingParam ? readGuestBookingToken(storage, bookingParam) : undefined;

    void pollCheckoutReturn({
      bookingId: bookingParam,
      bookingAccessToken: guestToken,
      fetchStatus: checkBookingPaymentStatus,
      onState: (next) => {
        if (!cancelled) setCheckoutReturnState(next);
      },
      onTerminal: (finalState) => {
        if ((finalState === "confirmed" || finalState === "slot_conflict") && bookingParam) {
          clearGuestBookingToken(storage, bookingParam);
        }
        if (finalState === "confirmed" && !cancelled) {
          setNow(Date.now());
        }
      },
      isCancelled: () => cancelled,
    });

    return () => {
      cancelled = true;
    };
  }, [params.checkout, params.booking, auth.available]);

  // Confirmed time on Faith's calendar, so a taken start time is never offered.
  useEffect(() => {
    if (!auth.available) {
      setBusyStatus("ready");
      return;
    }
    let live = true;
    setBusyStatus("loading");
    readBusy(Date.now())
      .then((b) => {
        if (!live) return;
        setBusy(b);
        setBusyStatus("ready");
      })
      .catch(() => {
        if (!live) return;
        setBusyStatus("error");
      });
    return () => {
      live = false;
    };
  }, [auth.available, now, busyRetry]);

  // A signed-in client starts from their own saved details.
  const userId = auth.session?.user.id;
  useEffect(() => {
    if (!userId) return;
    let live = true;
    setEmail((e) => e || auth.email);
    readMyProfile(userId)
      .then((p) => {
        if (!live || !p) return;
        setName((n) => n || p.full_name);
        setPhone((n) => n || p.phone);
        setEmailUpdates(p.email_updates_opt_in);
        setSmsUpdates(p.sms_updates_opt_in);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [userId, auth.email]);

  // Keep the selected service valid if the saved menu updates after mount. A service that is no longer offered is
  // cleared (never swapped for another one); an explicit link to a service that only appears once the saved menu loads
  // is honored then, unless the customer has already picked something themselves.
  useEffect(() => {
    if (serviceKey && !findService(serviceKey, bookable)) {
      setServiceKey(undefined);
      setChoiceKey(undefined);
      setAddOnKeys([]);
      return;
    }
    if (!serviceKey && !servicePicked.current && params.service) {
      const linked = findService(params.service, bookable);
      if (linked) setServiceKey(linked.key);
    }
  }, [bookable, serviceKey, params.service]);

  // A mobile shortcut never leaves Mobile selected when Faith isn't offering mobile visits.
  useEffect(() => {
    if (location === "mobile" && !mobileOffered) setLocation(undefined);
  }, [location, mobileOffered]);

  // On web, mount Cloudflare Turnstile during checkout review when EXPO_PUBLIC_TURNSTILE_SITE_KEY is configured.
  useEffect(() => {
    if (Platform.OS !== "web" || !TURNSTILE_SITE_KEY || !reviewing || previewed || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }
    let cancelled = false;
    let widgetId: string | undefined;

    const mountWidget = () => {
      if (cancelled || !window?.turnstile || !turnstileRef.current) return;
      widgetId = window.turnstile.render(turnstileRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: (token) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(undefined),
        "error-callback": () => setTurnstileToken(undefined),
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existing = document.querySelector('script[data-turnstile="1"]');
      if (existing) {
        existing.addEventListener("load", mountWidget, { once: true });
      } else {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.dataset.turnstile = "1";
        script.addEventListener("load", mountWidget, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (widgetId && window?.turnstile) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // Ignore teardown errors if the widget container was already detached.
        }
      }
    };
  }, [reviewing, previewed]);

  const publicStudio = locationSchedule.studioAddress || `${business.street}, ${business.city}`;
  const plan = travelPlan(locationSchedule, dayKey, publicStudio);
  const currentEstimateKey = estimateKey(dayKey, plan, address);
  // The tier only ever comes from a finished drive estimate for this exact date, origin and address.
  const tier = location === "mobile" ? tierFromEstimate(estimate, currentEstimateKey) : undefined;
  const estimateCurrent = estimate.status !== "idle" && estimate.key === currentEstimateKey;

  const q = quote({ serviceKey, choiceKey, addOnKeys, location: location ?? "studio", travelTier: tier, services: bookable, fees: rules });
  const minutes = q && !q.needsChoice ? q.minutes : 0;
  const bundle = q ? bundleSuggestion(q.service, addOnKeys) : undefined;

  const availabilityState = useMemo<AvailabilityState>(() => ({ status: busyStatus, busy }), [busyStatus, busy]);
  const days = useMemo(
    () =>
      bookingDays(now, rules.windowDays).map((key) => ({
        key,
        ...dayParts(key),
        slots: availableSlotsForDay(availabilityState, key, minutes, now, rules, week),
      })),
    [availabilityState, now, minutes, rules, week],
  );
  const day = days.find((d) => d.key === dayKey);
  const dayAvailability = useMemo(
    () => resolveDayAvailability(availabilityState, day?.key, minutes, now, slot, rules, week),
    [availabilityState, day?.key, minutes, now, slot, rules, week],
  );
  const slotOpen = dayAvailability.slotOpen;
  // A start time the current selection no longer allows (longer service, coarser cadence, newly busy, or failed
  // availability fetch) is cleared for good, so a later, shorter choice can never bring it back selected. A time that
  // still fits is kept. While loading or while the length is unknown (a tier not picked yet), the selection is held
  // until the refresh finishes.
  const slotInvalid = dayAvailability.shouldClearSlot;
  useEffect(() => {
    if (!slotInvalid) return;
    setSlot(undefined);
    if (sent === "no") setReviewing(false);
  }, [slotInvalid, sent]);
  const groups = (["Morning", "Afternoon", "Evening"] as const)
    .map((part) => ({ part, slots: day?.slots.filter((s) => partOfDay(s) === part) ?? [] }))
    .filter((g) => g.slots.length);

  function retryBusy() {
    tick();
    setBusyRetry((count) => count + 1);
  }

  // Paying in full is only offered for an exact, fixed price. Anything Faith still has to confirm is deposit-only.
  // Which payment routes the checkout server accepts for this exact selection (same rule as the server guard).
  const routes = q ? checkoutRoutes(q) : { deposit: false, full: false };
  const payFull = paymentChoice === "full" && routes.full;
  // The chosen payment is one the server would refuse (e.g. a $50 deposit on a $10–$50 estimate): nothing is offered
  // as payable and nothing is sent. Faith confirms the price and deposit with the customer instead.
  const checkoutBlocked = Boolean(q && !q.needsChoice) && !(payFull || routes.deposit);
  const depositNotice = depositNoticeFor(q, routes);
  useEffect(() => {
    if (paymentChoice === "full" && q && !q.exact) setPaymentChoice("deposit");
  }, [paymentChoice, q]);
  const dueNow = q ? (payFull ? q.total : q.deposit) : 0;
  const balanceText = !q
    ? ""
    : payFull
      ? money(0)
      : q.exact && q.balance !== undefined
        ? money(q.balance)
        : q.depositCoversEstimate
          ? "Faith confirms (your deposit may cover it)"
          : `About ${rangeLabel(Math.max(0, q.total - q.deposit), q.totalMax === undefined ? undefined : Math.max(0, q.totalMax - q.deposit))}, Faith confirms`;

  const problems = {
    location: !location ? "Choose a studio visit or a mobile visit." : undefined,
    service: !q ? "Choose a service." : undefined,
    address: location === "mobile" && address.trim().length < 6 ? "Enter the street address Faith is coming to." : undefined,
    choice: q?.needsChoice ? "Pick one to see your price and times." : undefined,
    time: !slotOpen
      ? busyStatus === "error"
        ? "Could not load open times. Retry in step 3."
        : busyStatus === "loading"
          ? "Checking open times…"
          : "Pick a day and a start time."
      : undefined,
    name: name.trim().length < 2 ? "Enter your full name." : undefined,
    email: /^\S+@\S+\.\S+$/.test(email.trim()) ? undefined : "Enter an email Faith can reach you at.",
    phone: phone.replace(/\D/g, "").length >= 10 ? undefined : "Enter a 10-digit phone number.",
  };

  function goTo(index: number) {
    setStep(index);
    scroll.current?.scrollTo({ y: Math.max(0, offsets.current[index] - PROGRESS_HEIGHT - 8), animated: true });
  }

  function onSection(index: number) {
    return (e: LayoutChangeEvent) => {
      offsets.current[index] = e.nativeEvent.layout.y;
    };
  }

  function onScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const y = e.nativeEvent.contentOffset.y + PROGRESS_HEIGHT + 40;
    let active = 0;
    offsets.current.forEach((top, i) => {
      if (top <= y) active = i;
    });
    if (active !== step) setStep(active);
  }

  function focusFirstInvalid() {
    const target = problems.name ? nameRef : problems.email ? emailRef : problems.phone ? phoneRef : undefined;
    if (!target) return;
    goTo(3);
    setTimeout(() => target.current?.focus(), 250);
  }

  function pickService(key: string) {
    servicePicked.current = true;
    if (key === serviceKey) return;
    setServiceKey(key);
    setChoiceKey(undefined);
    setAddOnKeys([]);
    setReviewing(false);
  }

  async function estimateDrive() {
    if (problems.address) {
      setChecked(true);
      return;
    }
    // Only a public Main Studio origin is ever routed from in the browser. No date: wait. Home Studio date: withheld.
    if (plan.status !== "estimate_from") return;
    const key = currentEstimateKey;
    const seq = ++estimateSeq.current;
    setEstimate({ status: "loading", key });
    const geocode = async (text: string) => {
      const res = await fetch(`https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&maxLocations=1&singleLine=${encodeURIComponent(text)}`);
      const loc = (await res.json())?.candidates?.[0]?.location;
      if (typeof loc?.x !== "number" || typeof loc?.y !== "number") throw new Error("no match");
      return { lon: loc.x as number, lat: loc.y as number };
    };
    try {
      // Route from the real public studio address, never a generic downtown point.
      const origin = await geocode(plan.query);
      const place = await geocode(address.trim());
      const route = await fetch(`https://router.project-osrm.org/route/v1/driving/${origin.lon},${origin.lat};${place.lon},${place.lat}?overview=false`);
      const seconds = (await route.json())?.routes?.[0]?.duration;
      if (typeof seconds !== "number") throw new Error("no route");
      if (!replyStillCurrent(key, seq, estimateSeq.current, key)) return;
      setEstimate((now) => (now.status === "loading" && now.key === key && seq === estimateSeq.current ? { status: "done", key, seconds } : now));
    } catch {
      setEstimate((now) => (now.status === "loading" && now.key === key && seq === estimateSeq.current ? { status: "failed", key } : now));
    }
  }

  function review() {
    // Never reset the mobile travel estimate or tier on validation failure!
    setChecked(true);
    setNow(Date.now());
    if (problems.location || problems.address) return goTo(0);
    if (problems.service || problems.choice) return goTo(1);
    if (problems.time) return goTo(2);
    if (problems.name || problems.email || problems.phone) return focusFirstInvalid();
    setReviewing(true);
    goTo(3);
  }

  async function submit() {
    // Never save a request whose checkout the server refuses: no booking row, no checkout call, no notification.
    if (!q || !day || slot === undefined || !slotOpen || sent === "sending" || checkoutBlocked) return;
    if (!auth.available) return setSent("previewed");
    setSent("sending");
    setSendProblem(undefined);
    setCheckoutNote(undefined);
    const start = phoenixInstant(day.key, slot);
    const label = appointmentLabel(start);
    const bookingId = randomUUID();
    const bookingAccessToken = userId ? undefined : generateBookingAccessToken();
    const paymentTag =
      payFull
        ? `Pay in full upfront (${money(q.total)})`
        : saveCardOnFile
          ? `Deposit now (${money(q.deposit)}) + save card on file`
          : `Deposit now (${money(q.deposit)}), balance after appointment`;

    try {
      await createBooking({
        id: bookingId,
        client_name: name.trim().slice(0, 160),
        client_email: email.trim(),
        client_phone: phone.trim().slice(0, 40),
        service_name: serviceLine(q.lines[0].label, q.addOns.map((a) => a.name)),
        duration_minutes: q.minutes,
        estimated_total: q.total,
        appointment_time: new Date(start).toISOString(),
        appointment_label: label,
        deposit_amount: q.deposit,
        payment_choice: payFull ? "full" : "deposit",
        notes: bookingNote(
          notes,
          location === "mobile"
            ? {
                address,
                fee: tier ? travelFee(tier, rules) : undefined,
                driveMinutes: tier && estimate.status === "done" ? Math.round(estimate.seconds / 60) : undefined,
                withheld: plan.status === "withheld",
              }
            : undefined,
          paymentTag,
        ),
        email_updates_opt_in: emailUpdates,
        sms_updates_opt_in: smsUpdates,
        user_id: userId,
        ...(bookingAccessToken ? { booking_access_token_hash: bookingAccessToken } : {}),
      });

      const checkout = await startBookingCheckout({
        bookingId,
        paymentChoice: payFull ? "full" : "deposit",
        saveCardOnFile: !payFull && saveCardOnFile,
        ...(bookingAccessToken ? { bookingAccessToken } : {}),
      });

      // Best-effort initial booking-received notification (server verifies bookingId, bookingAccessToken/JWT, Turnstile token & opt-ins).
      sendBookingNotification({
        bookingId,
        type: "booking_received",
        turnstileToken,
        ...(bookingAccessToken ? { bookingAccessToken } : {}),
      }).catch(() => undefined);

      if (checkout.mode === "stripe_redirect" && checkout.url && Platform.OS === "web" && typeof window !== "undefined" && window) {
        if (bookingAccessToken) {
          saveGuestBookingToken(getGuestTokenStorage(), bookingId, bookingAccessToken);
        }
        window.location.assign(checkout.url);
        return;
      }

      setCheckoutNote(checkout.message);
      setSent("sent");
    } catch (error) {
      setSent("no");
      setSendProblem(plainError(error, "Your request could not be sent. Check your connection and try again."));
      setNow(Date.now());
    }
  }

  const show = (problem: string | undefined) => (checked ? problem : undefined);
  const when = day && slot !== undefined && (slotOpen || busyStatus === "loading") ? `${day.weekday}, ${day.month} ${day.day} at ${timeLabel(slot)}` : undefined;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <TopBar back />
      <ScrollView
        ref={scroll}
        className="flex-1 bg-background"
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        stickyHeaderIndices={[1]}
        scrollEventThrottle={16}
        onScroll={onScroll}
        contentContainerStyle={{ paddingBottom: insets.bottom + 48 }}
      >
        <View style={readable} className="px-margin pb-item pt-stack">
          <Text accessibilityRole="header" className="font-display-italic text-[44px] leading-[50px] text-foreground">
            Lock in your chair.
          </Text>
          {params.checkout === "success" && checkoutReturnState === "checking" ? (
            <View accessibilityLiveRegion="polite" className="mt-stack flex-row items-center gap-stack rounded-card border-hairline border-foreground/20 bg-card p-inset">
              <ActivityIndicator color={colors.primary} />
              <View className="flex-1">
                <Text className="font-body-semibold text-[15px] text-foreground">Checking your payment…</Text>
                <Text className="text-[14px] leading-[20px] text-muted-foreground">
                  Confirming with Stripe before locking in your time with Faith.
                </Text>
              </View>
            </View>
          ) : params.checkout === "success" && checkoutReturnState === "confirmed" ? (
            <View accessibilityLiveRegion="polite" className="mt-stack rounded-card border-hairline border-primary/40 bg-card p-inset">
              <Text className="font-body-semibold text-[15px] text-primary">Payment received — thank you!</Text>
              <Text className="text-[14px] leading-[20px] text-card-foreground">
                Your booking is locked in with Faith. After your appointment, you&apos;ll receive a quick tip &amp; review prompt.
              </Text>
            </View>
          ) : params.checkout === "success" && checkoutReturnState === "slot_conflict" ? (
            <View accessibilityLiveRegion="polite" className="mt-stack rounded-card border-hairline border-primary/40 bg-card p-inset">
              <Text className="font-body-semibold text-[15px] text-primary">Payment received — time needs an update</Text>
              <Text className="text-[14px] leading-[20px] text-card-foreground">
                Another booking just confirmed that slot. Faith has your payment record and will reach out to reschedule or refund. Text Faith at {business.phone} if you need help sooner.
              </Text>
            </View>
          ) : params.checkout === "success" && checkoutReturnState === "unverified" ? (
            <View accessibilityLiveRegion="polite" className="mt-stack rounded-card border-hairline border-foreground/20 bg-card p-inset">
              <Text className="font-body-semibold text-[15px] text-foreground">Payment not confirmed yet</Text>
              <Text className="text-[14px] leading-[20px] text-muted-foreground">
                Your time isn&apos;t locked in until payment is verified. If you just paid, refresh in a moment or text Faith at {business.phone}.
              </Text>
            </View>
          ) : params.checkout === "cancelled" ? (
            <View className="mt-stack rounded-card border-hairline border-foreground/20 bg-card p-inset">
              <Text className="font-body-semibold text-[15px] text-foreground">Checkout paused</Text>
              <Text className="text-[14px] leading-[20px] text-muted-foreground">
                Your booking request is still saved. No card was charged. Text Faith at {business.phone} if you need help.
              </Text>
            </View>
          ) : null}
        </View>

        <View className="bg-background">
          <View style={[readable, { minHeight: PROGRESS_HEIGHT }]} accessibilityRole="tablist" className="flex-row px-stack">
            {STEPS.map((label, i) => {
              const current = i === step;
              return (
                <Pressable
                  key={label}
                  accessibilityRole="tab"
                  aria-selected={current}
                  accessibilityLabel={`Step ${i + 1} of 4, ${label}`}
                  onPress={() => goTo(i)}
                  className="min-h-[56px] flex-1 items-center justify-center gap-inline active:opacity-60"
                >
                  <View className={compactSteps ? "items-center gap-[2px]" : "flex-row items-center gap-inline"}>
                    <View className={cn("h-[20px] w-[20px] items-center justify-center rounded-full border-hairline", current ? "border-primary bg-primary" : "border-foreground/40")}>
                      <Text className={cn("font-body-bold text-[11px] leading-[14px]", current ? "text-primary-foreground" : "text-muted-foreground")}>{i + 1}</Text>
                    </View>
                    <Text numberOfLines={1} className={cn("text-center text-[12px] leading-[16px]", current ? "font-body-semibold text-primary" : "font-body-medium text-muted-foreground")}>{label}</Text>
                  </View>
                  <View className={cn("h-[2px] w-full rounded-full", current ? "bg-primary" : "bg-transparent")} />
                </Pressable>
              );
            })}
          </View>
          <Hairline />
        </View>

        <View style={readable} onLayout={onSection(0)} className="gap-item px-margin pt-group">
          <StepHeading number={1} title="Location" />
          <View accessibilityRole="radiogroup" className="gap-stack">
            <Option title="Studio visit" detail={locationSchedule.studioAddress || `${business.street}, ${business.city}`} selected={location === "studio"} onPress={() => setLocation("studio")} />
            {mobileOffered ? <Option title="Mobile visit" detail="Faith comes to you" trailing={`+${money(rules.travelUnder)} / +${money(rules.travelOver)}`} selected={location === "mobile"} onPress={() => setLocation("mobile")} /> : null}
          </View>
          <Problem>{show(problems.location)}</Problem>
          {location === "mobile" ? (
            <View className="gap-item">
              <View className="gap-stack">
                <Text className="font-body-medium text-[13px] text-muted-foreground">Mobile street address</Text>
                <Input
                  value={address}
                  aria-invalid={Boolean(show(problems.address))}
                  onChangeText={(t) => {
                    setAddress(t);
                    estimateSeq.current += 1;
                    setEstimate({ status: "idle" });
                  }}
                  placeholder="Street, city, ZIP"
                  autoComplete="street-address"
                  textContentType="fullStreetAddress"
                  accessibilityLabel="Mobile street address, required"
                />
                <Problem>{show(problems.address)}</Problem>
              </View>
              {plan.status === "estimate_from" ? (
                <PillButton quiet label="Estimate drive & travel fee" disabled={estimate.status === "loading"} onPress={estimateDrive} />
              ) : null}
              <Text className="text-[13px] leading-[18px] text-muted-foreground">
                {plan.status === "needs_date"
                  ? "Faith's starting point depends on the date, so pick your day in step 3 first. Travel is estimated for that date."
                  : plan.status === "withheld"
                    ? "On this date Faith starts from her private Home Studio, so the travel fee can't be estimated online. Faith confirms it with you."
                    : `Estimated from Faith's studio at ${plan.query} for this date. Changing the date or your address clears the estimate.`}
              </Text>
              <View accessibilityLiveRegion="polite" className="min-h-[22px] flex-row items-center gap-stack">
                {estimate.status === "loading" && estimateCurrent ? <ActivityIndicator color={colors.primary} /> : null}
                <Text className="flex-1 font-body-medium text-[15px] leading-[21px] text-foreground">
                  {estimateCurrent && estimate.status === "loading"
                    ? "Estimating your drive…"
                    : estimateCurrent && estimate.status === "done" && tier
                      ? `About ${Math.round(estimate.seconds / 60)} minutes away (estimate). Travel fee about ${money(travelFee(tier, rules))}. Faith verifies travel.`
                      : estimateCurrent && estimate.status === "failed"
                        ? safeTravelError()
                        : `Travel fee: +${money(rules.travelUnder)} under 30 minutes away, +${money(rules.travelOver)} at 30 minutes or more. Faith confirms it.`}
                </Text>
              </View>
            </View>
          ) : null}
        </View>

        <View style={readable} onLayout={onSection(1)} className="gap-item px-margin pt-group">
          <StepHeading number={2} title="Services" />
          <View accessibilityRole="radiogroup" className="gap-stack">
            {bookable.map((s) => (
              <Option
                key={s.key}
                title={s.name}
                detail={`${s.key === "all3" && s.desc ? `Includes ${s.desc.replace(/\.$/, "").toLowerCase()}. ` : ""}${s.duration} · ${money(s.deposit)} deposit`}
                trailing={s.price}
                selected={s.key === serviceKey}
                onPress={() => pickService(s.key)}
              />
            ))}
          </View>
          <Problem>{show(problems.service)}</Problem>
          {q?.service.key === "treatment" ? (
            <Text className="text-[13px] leading-[18px] text-muted-foreground">
              Online, a treatment books on its own. Want one with a loc service? Book the loc service and ask for the treatment in your notes. That is a request only: it is not in your quoted price, time or reserved slot until Faith confirms it.
            </Text>
          ) : null}
          {q?.service.choices ? (
            <View className="gap-stack pt-stack">
              <Text className="font-body-semibold text-[17px] text-foreground">{q.service.choiceLabel}</Text>
              <View accessibilityRole="radiogroup" className="gap-stack">
                {q.service.choices.map((c) => (
                  <Option
                    key={c.key}
                    title={c.name}
                    detail={c.perUnit ? `${c.detail} · estimate, Faith confirms your count` : c.detail}
                    trailing={c.perUnit ? rangeLabel(q.service.basePrice + c.perUnit.rate * c.perUnit.minCount, q.service.basePrice + c.perUnit.rate * c.perUnit.maxCount) : c.from ? `From ${money(c.price)}` : money(c.price)}
                    selected={c.key === choiceKey}
                    onPress={() => setChoiceKey(c.key)}
                  />
                ))}
              </View>
              <Problem>{show(problems.choice)}</Problem>
            </View>
          ) : null}
          {q?.service.addOns.length ? (
            <View className="gap-stack pt-stack">
              <Text className="font-body-semibold text-[17px] text-foreground">Add-ons</Text>
              {q.service.addOns.map((a) => (
                <Option key={a.key} multiple title={a.name} detail={addOnDetail(a)} trailing={`+${money(a.price)}`} selected={addOnKeys.includes(a.key)} onPress={() => setAddOnKeys(toggleAddOn(q.service, addOnKeys, a.key))} />
              ))}
              {bundle ? (
                <View accessibilityLiveRegion="polite" className="gap-stack rounded-card border-hairline border-primary/30 bg-card px-inset py-item">
                  <Text className="text-[14px] leading-[20px] text-card-foreground">
                    You picked these one by one ({money(bundle.separate)}). The menu also lists {bundle.name} at {money(bundle.price)}. Switch only if that is what you want; Faith confirms what&apos;s included.
                  </Text>
                  <PillButton quiet label={`Switch to ${bundle.name} (${money(bundle.price)})`} onPress={() => setAddOnKeys(toggleAddOn(q.service, addOnKeys, bundle.key))} />
                </View>
              ) : null}
            </View>
          ) : null}
          {depositNotice ? (
            <View accessibilityLiveRegion="polite" nativeID="book-deposit-notice" className="rounded-card border-hairline border-primary/30 bg-card px-inset py-item">
              <Text className="text-[14px] leading-[20px] text-card-foreground">{depositNotice}</Text>
            </View>
          ) : null}
          {q?.service.photosRequired ? (
            <View className="gap-stack rounded-card border-hairline border-foreground/15 bg-card px-inset py-item">
              <Text className="font-body-semibold text-[14px] text-card-foreground">Photos of your locs are required before this appointment</Text>
              <Text className="text-[13px] leading-[18px] text-muted-foreground">
                {auth.session
                  ? "Add them in My Loc Photos on your account. Uploading photos does not send your booking: come back here and finish your request."
                  : "Sign in to add them in My Loc Photos, or text them to Faith. Uploading photos does not send your booking: come back here and finish your request."}
              </Text>
              <PillButton quiet label={auth.session ? "Open My Loc Photos" : "Sign in to add photos"} onPress={() => (auth.session ? router.push("/account") : router.push({ pathname: "/sign-in", params: { mode: "in" } }))} />
            </View>
          ) : null}
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Your deposit goes toward your total.</Text>
        </View>

        <View style={readable} onLayout={onSection(2)} className="gap-item pt-group">
          <View className="gap-inline px-margin">
            <StepHeading number={3} title="Date & Time" />
            <Text className="text-[13px] leading-[18px] text-muted-foreground">
              Phoenix time{minutes ? ` · ${durationLabel(minutes)}` : ""}
            </Text>
          </View>
          {minutes ? (
            busyStatus === "loading" ? (
              <View className="px-margin">
                <View accessibilityLiveRegion="polite" className="min-h-[120px] flex-row items-center justify-center gap-stack rounded-card border-hairline border-foreground/15 bg-card p-inset">
                  <ActivityIndicator color={colors.primary} />
                  <Text className="font-body-medium text-[15px] text-foreground">Checking open times…</Text>
                </View>
              </View>
            ) : busyStatus === "error" ? (
              <View className="px-margin">
                <View accessibilityRole="alert" accessibilityLiveRegion="assertive" className="gap-item rounded-card border-hairline border-primary/40 bg-card p-inset">
                  <View className="flex-row items-start gap-stack">
                    <SymbolView {...symbolProps("exclamationmark.triangle.fill")} size={16} tintColor={colors.primary} style={{ marginTop: 2 }} />
                    <Text className="flex-1 font-body-medium text-[15px] leading-[21px] text-foreground">
                      Couldn&apos;t load open times. Check your connection and try again.
                    </Text>
                  </View>
                  <PillButton label="Retry" onPress={retryBusy} />
                </View>
              </View>
            ) : (
              <>
                <View accessibilityRole="radiogroup" accessibilityLabel="Date">
                  <FlatList
                    horizontal
                    data={days}
                    keyExtractor={(d) => d.key}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
                    renderItem={({ item }) => {
                      const selected = item.key === dayKey;
                      const closed = !item.slots.length;
                      return (
                        <Pressable
                          accessibilityRole="radio"
                          aria-checked={selected}
                          aria-disabled={closed}
                          accessibilityLabel={`${item.weekday} ${item.month} ${item.day}, ${closed ? "no open times" : `${item.slots.length} open times`}`}
                          disabled={closed}
                          onPress={() => {
                            tick();
                            const prevOrigin = locationForDate(locationSchedule, dayKey);
                            const nextOrigin = locationForDate(locationSchedule, item.key);
                            setDayKey(item.key);
                            setSlot(undefined);
                            // Preserve travel fee estimate unless the scheduled studio origin actually changed for this date.
                            // Any date change invalidates the drive estimate: it was computed for the old date's origin.
                            if (item.key !== dayKey || prevOrigin !== nextOrigin) {
                              estimateSeq.current += 1;
                              setEstimate({ status: "idle" });
                            }
                          }}
                          className={cn("min-h-[76px] w-[60px] items-center justify-center rounded-card border-hairline active:opacity-70", selected ? "border-primary bg-primary" : "border-foreground/15 bg-card", closed && "opacity-40")}
                        >
                          <Text className={cn("font-body-medium text-[12px]", selected ? "text-primary-foreground" : "text-muted-foreground")}>{item.weekday}</Text>
                          <Text className={cn("font-display text-[26px] leading-[30px]", selected ? "text-primary-foreground" : "text-card-foreground")}>{item.day}</Text>
                          <Text className={cn("font-body-medium text-[12px]", selected ? "text-primary-foreground" : "text-muted-foreground")}>{item.month}</Text>
                        </Pressable>
                      );
                    }}
                  />
                </View>
                <View className="gap-item px-margin">
                  {day ? (
                    <Text nativeID="book-selected-date" accessibilityRole="header" accessibilityLiveRegion="polite" className="font-body-semibold text-[15px] text-foreground">
                      Times for {day.weekday}, {day.month} {day.day}
                    </Text>
                  ) : null}
                  {day ? (
                    <View accessibilityRole="radiogroup" accessibilityLabel={`Times for ${day.weekday}, ${day.month} ${day.day}`} className="gap-item">
                      {groups.map((g) => (
                        <View key={g.part} className="gap-stack">
                          <Text className="font-body-semibold text-[13px] text-muted-foreground">{g.part}</Text>
                          <View className="flex-row flex-wrap gap-stack">
                            {g.slots.map((s) => {
                              const selected = s === slot;
                              return (
                                <Pressable
                                  key={s}
                                  accessibilityRole="radio"
                                  aria-checked={selected}
                                  onPress={() => {
                                    tick();
                                    setSlot(s);
                                  }}
                                  className={cn("min-h-[44px] min-w-[96px] items-center justify-center rounded-full border-hairline px-inset active:opacity-70", selected ? "border-primary bg-primary" : "border-foreground/20 bg-card")}
                                >
                                  <Text className={cn("font-body-medium text-[15px]", selected ? "text-primary-foreground" : "text-card-foreground")}>{timeLabel(s)}</Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>
                      ))}
                    </View>
                  ) : (
                    <Text className="text-[15px] leading-[21px] text-foreground">Pick a day to see start times.</Text>
                  )}
                  <Problem>{show(problems.time)}</Problem>
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">Faith confirms your exact time after reviewing your request.</Text>
                </View>
              </>
            )
          ) : (
            <Text className="px-margin text-[15px] leading-[21px] text-foreground">Finish step 2 to see start times.</Text>
          )}
        </View>

        <View style={readable} onLayout={onSection(3)} className="gap-item px-margin pt-group">
          <StepHeading number={4} title="Your Info & Checkout" />
          {!auth.session ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create a free account, Sign up"
              onPress={() => router.push({ pathname: "/sign-in", params: { mode: "up" } })}
              className="min-h-[56px] flex-row items-center justify-between gap-item rounded-card border-hairline border-primary/25 bg-card px-inset py-item active:opacity-70"
            >
              <View className="flex-1 gap-inline">
                <Text className="font-body-semibold text-[14px] text-card-foreground">Create a free account</Text>
                <Text className="text-[12px] leading-[17px] text-muted-foreground">Save your contact info, upload loc photos, and rebook in one tap.</Text>
              </View>
              <View className="min-h-[44px] items-center justify-center rounded-full bg-primary/15 px-item">
                <Text className="font-body-semibold text-[13px] text-primary">Sign up</Text>
              </View>
            </Pressable>
          ) : null}

          {reviewing && q ? (
            <View style={{ minHeight: formHeight }} className="gap-item">
              <View className="flex-row items-center justify-between">
                <Text accessibilityRole="header" className="font-body-semibold text-[17px] text-foreground">
                  {sent === "sent" ? "Request sent!" : previewed ? "Request preview" : "Review your booking"}
                </Text>
                {previewed ? null : (
                  <Pressable accessibilityRole="button" accessibilityLabel="Edit your request" onPress={() => setReviewing(false)} className="min-h-[44px] min-w-[44px] items-end justify-center active:opacity-60">
                    <Text className="font-body-semibold text-[15px] text-primary">Edit</Text>
                  </Pressable>
                )}
              </View>
              <View className="rounded-card bg-card px-inset py-stack">
                <SummaryRow label="When" value={when ?? ""} />
                <SummaryRow label="Where" value={location === "mobile" ? "Mobile visit" : "Studio"} />
                {location === "mobile" ? <SummaryRow label="Visit address" value={address.trim()} /> : null}
                <SummaryRow label="Name" value={name.trim()} />
                <SummaryRow label="Phone" value={phone.trim()} />
                <Hairline />
                {q.lines.map((line) => (
                  <SummaryRow key={line.label} label={line.label} value={lineLabel(line)} />
                ))}
                <SummaryRow label="Time reserved" value={durationLabel(q.minutes)} />
                <Hairline />
                <SummaryRow strong label={q.exact ? "Total" : "Estimated total"} value={totalLabel(q)} />
                {checkoutBlocked ? (
                  <SummaryRow label="Deposit" value="Faith confirms" />
                ) : (
                  <>
                    <SummaryRow label={payFull ? "Paying in full now" : "Deposit due now (credited)"} value={money(dueNow)} />
                    <SummaryRow label={payFull ? "Balance at appointment" : saveCardOnFile ? "Balance (saved card after visit)" : "Balance at appointment"} value={balanceText} />
                  </>
                )}
              </View>
              {!q.exact && !checkoutBlocked ? (
                <Text className="text-[13px] leading-[18px] text-muted-foreground">
                  This is an estimate. Faith confirms your final price{location === "mobile" ? " and travel fee" : ""} before the rest is due.
                </Text>
              ) : null}
              {previewed ? (
                <View accessibilityLiveRegion="polite" className="gap-item">
                  <Text className="font-body-semibold text-base leading-[23px] text-foreground">
                    {sent === "sent"
                      ? checkoutNote || `Faith has your request! It stays pending until your ${money(dueNow)} ${payFull ? "payment" : "deposit"} is confirmed. No money has been taken yet.`
                      : "This is a preview. Nothing was sent to Faith, no appointment was created and no money was taken."}
                  </Text>
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">
                    After your appointment, you&apos;ll automatically get a quick prompt to leave a tip or review for Faith.
                  </Text>
                  <PillButton quiet label={`Text Faith at ${business.phone}`} onPress={contact.text} />
                  <PillButton
                    quiet
                    label="Book another appointment"
                    onPress={() => {
                      setSent("no");
                      setReviewing(false);
                      setSlot(undefined);
                      goTo(0);
                    }}
                  />
                </View>
              ) : checkoutBlocked ? (
                <View accessibilityLiveRegion="polite" nativeID="book-checkout-blocked" className="gap-item">
                  <Text className="font-body-semibold text-base leading-[23px] text-foreground">{depositNotice}</Text>
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">Nothing has been sent to Faith and no card was charged.</Text>
                  <PillButton
                    label="Change service"
                    onPress={() => {
                      setReviewing(false);
                      goTo(1);
                    }}
                  />
                  <PillButton quiet label={`Text Faith at ${business.phone}`} onPress={contact.text} />
                </View>
              ) : (
                <View className="gap-item">
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">
                    {payFull
                      ? `Paying ${money(q.total)} upfront locks in your chair with $0 remaining at your visit. Cancel or reschedule 24+ hours ahead for refund eligibility.`
                      : `A ${money(q.deposit)} deposit locks in your chair (credited toward your total). Cancel or reschedule at least 24 hours ahead for refund eligibility.`}{" "}
                    A post-appointment tip &amp; review prompt follows every visit.
                  </Text>
                  <PaymentMarks />
                  {Platform.OS === "web" && TURNSTILE_SITE_KEY ? <View ref={turnstileRef as never} nativeID="book-turnstile" /> : null}
                  <Problem>{sendProblem}</Problem>
                  <PillButton
                    label={
                      sent === "sending"
                        ? "Locking in your request…"
                        : payFull
                          ? `Continue & pay ${money(q.total)}`
                          : `Continue & pay ${money(q.deposit)} deposit`
                    }
                    disabled={sent === "sending" || busyStatus !== "ready"}
                    onPress={submit}
                  />
                </View>
              )}
            </View>
          ) : (
            <View onLayout={(e) => setFormHeight(e.nativeEvent.layout.height)} className="gap-item">
              <View className="gap-stack">
                <View className="gap-inline">
                  <Text className="font-body-medium text-[13px] text-muted-foreground">Full name</Text>
                  <Input ref={nameRef} nativeID="book-name" aria-invalid={Boolean(show(problems.name))} value={name} onChangeText={setName} placeholder="Your full name" autoComplete="name" textContentType="name" accessibilityLabel="Your full name, required" />
                </View>
                <Problem>{show(problems.name)}</Problem>
                <View className="gap-inline">
                  <Text className="font-body-medium text-[13px] text-muted-foreground">Email address</Text>
                  <Input ref={emailRef} nativeID="book-email" aria-invalid={Boolean(show(problems.email))} value={email} onChangeText={setEmail} placeholder="Email address" keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" accessibilityLabel="Email address, required" />
                </View>
                <Problem>{show(problems.email)}</Problem>
                <View className="gap-inline">
                  <Text className="font-body-medium text-[13px] text-muted-foreground">Phone number</Text>
                  <Input ref={phoneRef} nativeID="book-phone" aria-invalid={Boolean(show(problems.phone))} value={phone} onChangeText={setPhone} placeholder="Phone number" keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" accessibilityLabel="Phone number, required" />
                </View>
                <Problem>{show(problems.phone)}</Problem>
                <View className="gap-inline">
                  <Text className="font-body-medium text-[13px] text-muted-foreground">Notes for Faith (optional)</Text>
                  <Input value={notes} onChangeText={setNotes} placeholder="Notes for Faith (optional)" multiline className="min-h-[88px]" textAlignVertical="top" accessibilityLabel="Notes for Faith, optional" />
                </View>
              </View>

              {q && !q.needsChoice ? (
                <View className="gap-stack">
                  <Text className="font-body-semibold text-[16px] text-foreground">How would you like to pay?</Text>
                  <View accessibilityRole="radiogroup" className="gap-stack">
                    {routes.deposit ? (
                      <Option
                        title="Pay deposit now"
                        detail="Required to lock in your chair; goes toward your total"
                        trailing={money(q.deposit)}
                        selected={paymentChoice === "deposit"}
                        onPress={() => setPaymentChoice("deposit")}
                      />
                    ) : null}
                    {routes.full ? (
                      <Option
                        title="Pay in full upfront"
                        detail="Fixed price: nothing owed at your appointment"
                        trailing={money(q.total)}
                        selected={paymentChoice === "full"}
                        onPress={() => {
                          setPaymentChoice("full");
                          setSaveCardOnFile(false);
                        }}
                      />
                    ) : null}
                  </View>
                  {depositNotice ? <Text className="text-[13px] leading-[18px] text-card-foreground">{depositNotice}</Text> : null}
                  {!q.exact ? (
                    <Text className="text-[12px] leading-[17px] text-muted-foreground">
                      Paying in full isn&apos;t offered for this booking because the final price{location === "mobile" ? " or travel fee" : ""} is an estimate Faith confirms.
                    </Text>
                  ) : null}
                  {paymentChoice === "deposit" && routes.deposit ? (
                    <Toggle
                      label="Save card on file for balance"
                      detail="Pay remaining balance easily after your appointment."
                      value={saveCardOnFile}
                      onChange={setSaveCardOnFile}
                    />
                  ) : null}
                  <Text className="text-[12px] leading-[17px] text-muted-foreground">
                    Tip &amp; review prompts are sent automatically after your appointment whether you pay a deposit or pay in full.
                  </Text>
                </View>
              ) : null}

              <View>
                <Toggle label="Email me about my appointment" value={emailUpdates} onChange={setEmailUpdates} />
                <Toggle label="Text me about my appointment" detail="Message and data rates may apply." value={smsUpdates} onChange={setSmsUpdates} />
              </View>

              {q ? (
                <View className="rounded-card bg-card px-inset py-stack">
                  {q.needsChoice ? (
                    <SummaryRow label={q.service.name} value={q.service.price} />
                  ) : (
                    q.lines.map((line) => <SummaryRow key={line.label} label={line.label} value={lineLabel(line)} />)
                  )}
                  {when ? <SummaryRow label="When" value={when} /> : null}
                  {q.needsChoice ? null : (
                    <>
                      <Hairline />
                      <SummaryRow strong label={q.exact ? "Total" : "Estimated total"} value={totalLabel(q)} />
                      {checkoutBlocked ? (
                        <SummaryRow label="Deposit" value="Faith confirms" />
                      ) : (
                        <>
                          <SummaryRow label={payFull ? "Due now (in full)" : "Deposit due now"} value={money(dueNow)} />
                          <SummaryRow label="Balance after visit" value={balanceText} />
                        </>
                      )}
                    </>
                  )}
                </View>
              ) : null}
              <PillButton label={checkoutBlocked ? "Review appointment" : payFull ? "Review appointment & full payment" : "Review appointment & deposit"} onPress={review} />
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
