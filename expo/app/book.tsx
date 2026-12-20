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
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { contact, Hairline, PaymentMarks, PillButton } from "@/components/brand";
import { Toggle } from "@/components/native";
import { TopBar } from "@/components/top-bar";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { createBooking, plainError, readBusy, readMyProfile, sendBookingNotification, startBookingCheckout } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { appointmentLabel, bookingDays, type Busy, dayParts, partOfDay, phoenixInstant, slotsForDay, timeLabel } from "@/lib/availability";
import { bookingNote, serviceLine } from "@/lib/bookings";
import { findService } from "@/lib/catalog";
import { tick } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { durationLabel, money, quote, tierForSeconds, toggleAddOn, travelFee, type Location, type TravelTier } from "@/lib/pricing";
import { locationForDate, useStudio } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

declare const window: { location: { origin: string; assign: (url: string) => void } } | undefined;

const STEPS = ["Location", "Services", "Date & Time", "Checkout"] as const;
const PROGRESS_HEIGHT = 56;
// Travel is estimated from Central Phoenix.
const STUDIO_ORIGIN = { lat: 33.4484, lon: -112.074 };

type Estimate = { status: "idle" } | { status: "loading" } | { status: "done"; seconds: number } | { status: "failed" };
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
  if (!children) return null;
  return (
    <Text accessibilityLiveRegion="polite" className="font-body-medium text-[13px] leading-[18px] text-primary">
      {children}
    </Text>
  );
}

function SummaryRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <View className="min-h-[36px] flex-row items-center justify-between gap-item">
      <Text className={cn("flex-1 text-[15px] text-card-foreground", strong && "font-body-semibold text-base")}>{label}</Text>
      <Text className={cn("text-[15px] text-card-foreground", strong ? "font-body-bold text-base" : "font-body-medium")}>{value}</Text>
    </View>
  );
}

export default function BookScreen() {
  const params = useLocalSearchParams<{ service?: string; location?: string; checkout?: string }>();
  const insets = useSafeAreaInsets();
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

  const [location, setLocation] = useState<Location>(params.location === "mobile" ? "mobile" : "studio");
  const [address, setAddress] = useState("");
  const [estimate, setEstimate] = useState<Estimate>({ status: "idle" });
  const [tier, setTier] = useState<TravelTier | undefined>();

  const [serviceKey, setServiceKey] = useState<string>(findService(params.service, bookable)?.key ?? bookable[0]?.key ?? "retwist");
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
  const previewed = sent === "sent" || sent === "previewed";
  const [formHeight, setFormHeight] = useState(0);
  const [busy, setBusy] = useState<Busy[]>([]);

  // Confirmed time on Faith's calendar, so a taken start time is never offered.
  useEffect(() => {
    if (!auth.available) return;
    let live = true;
    readBusy(Date.now())
      .then((b) => live && setBusy(b))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [auth.available, now]);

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

  // Keep selected service valid if the saved menu updates after mount.
  useEffect(() => {
    if (bookable.length && !findService(serviceKey, bookable)) setServiceKey(bookable[0].key);
  }, [bookable, serviceKey]);

  const q = quote({ serviceKey, choiceKey, addOnKeys, location, travelTier: tier, services: bookable, fees: rules });
  const minutes = q && !q.needsChoice ? q.minutes : 0;

  const days = useMemo(
    () => bookingDays(now, rules.windowDays).map((key) => ({ key, ...dayParts(key), slots: slotsForDay(key, minutes, now, busy, rules, week) })),
    [now, minutes, busy, rules, week],
  );
  const day = days.find((d) => d.key === dayKey);
  const slotOpen = day && slot !== undefined && day.slots.includes(slot);
  const groups = (["Morning", "Afternoon", "Evening"] as const)
    .map((part) => ({ part, slots: day?.slots.filter((s) => partOfDay(s) === part) ?? [] }))
    .filter((g) => g.slots.length);

  const originKind = locationForDate(locationSchedule, dayKey);
  const originAddress =
    originKind === "home" && locationSchedule.homeAddress.trim()
      ? locationSchedule.homeAddress.trim()
      : locationSchedule.studioAddress || `${business.street}, ${business.city}`;

  const dueNow = q ? (paymentChoice === "full" ? q.total : q.deposit) : 0;
  const remainingAfter = q ? (paymentChoice === "full" ? 0 : q.balance) : 0;

  const problems = {
    address: location === "mobile" && address.trim().length < 6 ? "Enter the street address Faith is coming to." : undefined,
    tier: location === "mobile" && !tier ? "Estimate the drive, or choose your drive tier." : undefined,
    choice: q?.needsChoice ? "Pick one to see your price and times." : undefined,
    time: !slotOpen ? "Pick a day and a start time." : undefined,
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

  function pickService(key: string) {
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
    setEstimate({ status: "loading" });
    try {
      let origin = STUDIO_ORIGIN;
      const originQuery = originKind === "home" && locationSchedule.homeAddress.trim() ? locationSchedule.homeAddress.trim() : locationSchedule.studioAddress;
      if (originQuery && originQuery !== `${business.street}, ${business.city}`) {
        const og = await fetch(`https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&maxLocations=1&singleLine=${encodeURIComponent(originQuery)}`);
        const oPlace = (await og.json())?.candidates?.[0]?.location;
        if (typeof oPlace?.x === "number" && typeof oPlace?.y === "number") origin = { lat: oPlace.y, lon: oPlace.x };
      }
      const geo = await fetch(`https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&maxLocations=1&singleLine=${encodeURIComponent(address.trim())}`);
      const place = (await geo.json())?.candidates?.[0]?.location;
      if (typeof place?.x !== "number" || typeof place?.y !== "number") throw new Error("no match");
      const route = await fetch(`https://router.project-osrm.org/route/v1/driving/${origin.lon},${origin.lat};${place.x},${place.y}?overview=false`);
      const seconds = (await route.json())?.routes?.[0]?.duration;
      if (typeof seconds !== "number") throw new Error("no route");
      setEstimate({ status: "done", seconds });
      setTier(tierForSeconds(seconds));
    } catch {
      setEstimate({ status: "failed" });
    }
  }

  function review() {
    // Never reset the mobile travel estimate or tier on validation failure!
    setChecked(true);
    setNow(Date.now());
    if (problems.address || problems.tier) return goTo(0);
    if (problems.choice) return goTo(1);
    if (problems.time) return goTo(2);
    if (problems.name || problems.email || problems.phone) return;
    setReviewing(true);
    goTo(3);
  }

  async function submit() {
    if (!q || !day || slot === undefined || sent === "sending") return;
    if (!auth.available) return setSent("previewed");
    setSent("sending");
    setSendProblem(undefined);
    setCheckoutNote(undefined);
    const start = phoenixInstant(day.key, slot);
    const label = appointmentLabel(start);
    const bookingId = randomUUID();
    const paymentTag =
      paymentChoice === "full"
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
        notes: bookingNote(
          notes,
          location === "mobile" && tier
            ? { address, fee: travelFee(tier, rules), driveMinutes: estimate.status === "done" ? Math.round(estimate.seconds / 60) : undefined }
            : undefined,
          paymentTag,
        ),
        email_updates_opt_in: emailUpdates,
        sms_updates_opt_in: smsUpdates,
        user_id: userId,
      });

      const checkout = await startBookingCheckout({
        bookingId,
        paymentChoice,
        saveCardOnFile: paymentChoice === "deposit" && saveCardOnFile,
      });

      // Best-effort initial booking-received notification (server verifies bookingId + opt-ins).
      sendBookingNotification({
        bookingId,
        type: "booking_received",
      }).catch(() => undefined);

      if (checkout.mode === "stripe_redirect" && checkout.url && Platform.OS === "web" && typeof window !== "undefined" && window) {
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
  const when = day && slotOpen && slot !== undefined ? `${day.weekday}, ${day.month} ${day.day} at ${timeLabel(slot)}` : undefined;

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
          {params.checkout === "success" ? (
            <View className="mt-stack rounded-card border-hairline border-primary/40 bg-card p-inset">
              <Text className="font-body-semibold text-[15px] text-primary">Payment received — thank you!</Text>
              <Text className="text-[14px] leading-[20px] text-card-foreground">
                Your booking is locked in with Faith. After your appointment, you&apos;ll receive a quick tip &amp; review prompt.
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
                  className="min-h-[52px] flex-1 items-center justify-center gap-inline active:opacity-60"
                >
                  <View className="flex-row items-center gap-inline">
                    <View className={cn("h-[20px] w-[20px] items-center justify-center rounded-full border-hairline", current ? "border-primary bg-primary" : "border-foreground/40")}>
                      <Text className={cn("font-body-bold text-[11px] leading-[14px]", current ? "text-primary-foreground" : "text-muted-foreground")}>{i + 1}</Text>
                    </View>
                    <Text numberOfLines={1} className={cn("text-[12px] leading-[16px]", current ? "font-body-semibold text-primary" : "font-body-medium text-muted-foreground")}>{label}</Text>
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
          {location === "mobile" ? (
            <View className="gap-item">
              <View className="gap-stack">
                <Text className="font-body-medium text-[13px] text-muted-foreground">Mobile street address</Text>
                <Input
                  value={address}
                  onChangeText={(t) => {
                    setAddress(t);
                    setEstimate({ status: "idle" });
                    setTier(undefined);
                  }}
                  placeholder="Street, city, ZIP"
                  autoComplete="street-address"
                  textContentType="fullStreetAddress"
                  accessibilityLabel="Mobile street address, required"
                />
                <Problem>{show(problems.address)}</Problem>
              </View>
              <PillButton quiet label="Estimate drive & travel fee" disabled={estimate.status === "loading"} onPress={estimateDrive} />
              <Text className="text-[13px] leading-[18px] text-muted-foreground">
                Estimates start from {originKind === "home" && locationSchedule.homeAddress.trim() ? "Faith's scheduled home studio for that date" : originAddress}. Changing your address clears the quote.
              </Text>
              <View accessibilityLiveRegion="polite" className="min-h-[22px] flex-row items-center gap-stack">
                {estimate.status === "loading" ? <ActivityIndicator color={colors.primary} /> : null}
                <Text className="flex-1 font-body-medium text-[15px] leading-[21px] text-foreground">
                  {estimate.status === "loading"
                    ? "Estimating your drive…"
                    : estimate.status === "done"
                      ? `About ${Math.round(estimate.seconds / 60)} minutes away. Travel fee ${money(travelFee(tierForSeconds(estimate.seconds), rules))}. Faith verifies travel.`
                      : estimate.status === "failed"
                        ? "The drive could not be estimated right now. Choose your drive tier below."
                        : tier
                          ? `Selected travel fee: ${money(travelFee(tier, rules))}.`
                          : "Not estimated yet. You can also choose your drive tier."}
                </Text>
              </View>
              <View accessibilityRole="radiogroup" className="gap-stack">
                <Option title="Under 30 minutes" trailing={`+${money(rules.travelUnder)}`} selected={tier === "under30"} onPress={() => setTier("under30")} />
                <Option title="30 minutes or more" trailing={`+${money(rules.travelOver)}`} selected={tier === "over30"} onPress={() => setTier("over30")} />
              </View>
              <Problem>{show(problems.tier)}</Problem>
            </View>
          ) : null}
        </View>

        <View style={readable} onLayout={onSection(1)} className="gap-item px-margin pt-group">
          <StepHeading number={2} title="Services" />
          <View accessibilityRole="radiogroup" className="gap-stack">
            {bookable.map((s) => (
              <Option key={s.key} title={s.name} detail={`${s.duration} · ${money(s.deposit)} deposit`} trailing={s.price} selected={s.key === serviceKey} onPress={() => pickService(s.key)} />
            ))}
          </View>
          {q?.service.choices ? (
            <View className="gap-stack pt-stack">
              <Text className="font-body-semibold text-[17px] text-foreground">{q.service.choiceLabel}</Text>
              <View accessibilityRole="radiogroup" className="gap-stack">
                {q.service.choices.map((c) => (
                  <Option key={c.key} title={c.name} detail={c.detail} trailing={c.from ? `From ${money(c.price)}` : money(c.price)} selected={c.key === choiceKey} onPress={() => setChoiceKey(c.key)} />
                ))}
              </View>
              <Problem>{show(problems.choice)}</Problem>
            </View>
          ) : null}
          {q?.service.addOns.length ? (
            <View className="gap-stack pt-stack">
              <Text className="font-body-semibold text-[17px] text-foreground">Add-ons</Text>
              {q.service.addOns.map((a) => (
                <Option key={a.key} multiple title={a.name} detail={a.detail || undefined} trailing={`+${money(a.price)}`} selected={addOnKeys.includes(a.key)} onPress={() => setAddOnKeys(toggleAddOn(q.service, addOnKeys, a.key))} />
              ))}
            </View>
          ) : null}
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            {q?.service.photosRequired ? "Faith needs photos of your locs before this appointment. " : ""}Your deposit goes toward your total.
          </Text>
        </View>

        <View style={readable} onLayout={onSection(2)} className="gap-item pt-group">
          <View className="gap-inline px-margin">
            <StepHeading number={3} title="Date & Time" />
            <Text className="text-[13px] leading-[18px] text-muted-foreground">
              Phoenix time{minutes ? ` · ${durationLabel(minutes)}` : ""}
            </Text>
          </View>
          {minutes ? (
            <>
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
                      accessibilityRole="button"
                      aria-selected={selected}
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
                        if (location === "mobile" && dayKey !== undefined && prevOrigin !== nextOrigin) {
                          setEstimate({ status: "idle" });
                          setTier(undefined);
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
              <View className="gap-item px-margin">
                {day ? (
                  groups.map((g) => (
                    <View key={g.part} className="gap-stack">
                      <Text className="font-body-semibold text-[13px] text-muted-foreground">{g.part}</Text>
                      <View className="flex-row flex-wrap gap-stack">
                        {g.slots.map((s) => {
                          const selected = s === slot;
                          return (
                            <Pressable
                              key={s}
                              accessibilityRole="button"
                              aria-selected={selected}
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
                  ))
                ) : (
                  <Text className="text-[15px] leading-[21px] text-foreground">Pick a day to see start times.</Text>
                )}
                <Problem>{show(problems.time)}</Problem>
                <Text className="text-[13px] leading-[18px] text-muted-foreground">
                  Posted hours: {studio.hoursLines.map((h) => `${h.days} ${h.time}`).join(", ")}. Faith confirms your exact time after reviewing your request.
                </Text>
              </View>
            </>
          ) : (
            <Text className="px-margin text-[15px] leading-[21px] text-foreground">Finish step 2 to see start times.</Text>
          )}
        </View>

        <View style={readable} onLayout={onSection(3)} className="gap-item px-margin pt-group">
          <StepHeading number={4} title="Your Info & Checkout" />
          {!auth.session ? (
            <View className="flex-row items-center justify-between gap-item rounded-card border-hairline border-primary/25 bg-card px-inset py-item">
              <View className="flex-1 gap-inline">
                <Text className="font-body-semibold text-[14px] text-card-foreground">Create a free account</Text>
                <Text className="text-[12px] leading-[17px] text-muted-foreground">Save your contact info, upload loc photos, and rebook in one tap.</Text>
              </View>
              <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/sign-in", params: { mode: "up" } })} className="min-h-[38px] items-center justify-center rounded-full bg-primary/15 px-item active:opacity-70">
                <Text className="font-body-semibold text-[13px] text-primary">Sign up</Text>
              </Pressable>
            </View>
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
                <SummaryRow label="Where" value={location === "studio" ? "Studio" : "Mobile visit"} />
                <SummaryRow label="Name" value={name.trim()} />
                <SummaryRow label="Phone" value={phone.trim()} />
                <Hairline />
                {q.lines.map((line) => (
                  <SummaryRow key={line.label} label={line.label} value={money(line.amount)} />
                ))}
                <SummaryRow label="Time reserved" value={durationLabel(q.minutes)} />
                <Hairline />
                <SummaryRow strong label="Estimated total" value={`${q.from ? "From " : ""}${money(q.total)}`} />
                <SummaryRow label={paymentChoice === "full" ? "Paying in full now" : "Deposit due now (credited)"} value={money(dueNow)} />
                <SummaryRow label={paymentChoice === "full" ? "Balance at appointment" : saveCardOnFile ? "Balance (saved card after visit)" : "Balance at appointment"} value={`${q.from && remainingAfter > 0 ? "From " : ""}${money(remainingAfter)}`} />
              </View>
              {previewed ? (
                <View accessibilityLiveRegion="polite" className="gap-item">
                  <Text className="font-body-semibold text-base leading-[23px] text-foreground">
                    {sent === "sent"
                      ? checkoutNote || `Faith has your request! It stays pending until your ${money(dueNow)} ${paymentChoice === "full" ? "payment" : "deposit"} is confirmed. No money has been taken yet.`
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
              ) : (
                <View className="gap-item">
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">
                    {paymentChoice === "full"
                      ? `Paying ${money(q.total)} upfront locks in your chair with $0 remaining at your visit. Cancel or reschedule 24+ hours ahead for refund eligibility.`
                      : `A ${money(q.deposit)} deposit locks in your chair (credited toward your total). Cancel or reschedule at least 24 hours ahead for refund eligibility.`}{" "}
                    A post-appointment tip &amp; review prompt follows every visit.
                  </Text>
                  <PaymentMarks />
                  <Problem>{sendProblem}</Problem>
                  <PillButton
                    label={
                      sent === "sending"
                        ? "Locking in your request…"
                        : paymentChoice === "full"
                          ? `Continue & pay ${money(q.total)}`
                          : `Continue & pay ${money(q.deposit)} deposit`
                    }
                    disabled={sent === "sending"}
                    onPress={submit}
                  />
                </View>
              )}
            </View>
          ) : (
            <View onLayout={(e) => setFormHeight(e.nativeEvent.layout.height)} className="gap-item">
              <View className="gap-stack">
                <Input value={name} onChangeText={setName} placeholder="Your full name" autoComplete="name" textContentType="name" accessibilityLabel="Your full name, required" />
                <Problem>{show(problems.name)}</Problem>
                <Input value={email} onChangeText={setEmail} placeholder="Email address" keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" accessibilityLabel="Email address, required" />
                <Problem>{show(problems.email)}</Problem>
                <Input value={phone} onChangeText={setPhone} placeholder="Phone number" keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" accessibilityLabel="Phone number, required" />
                <Problem>{show(problems.phone)}</Problem>
                <Input value={notes} onChangeText={setNotes} placeholder="Notes for Faith (optional)" multiline className="min-h-[88px]" textAlignVertical="top" accessibilityLabel="Notes for Faith, optional" />
              </View>

              {q && !q.needsChoice ? (
                <View className="gap-stack">
                  <Text className="font-body-semibold text-[16px] text-foreground">How would you like to pay?</Text>
                  <View accessibilityRole="radiogroup" className="gap-stack">
                    <Option
                      title="Pay deposit now"
                      detail="Required to lock in your chair; goes toward your total"
                      trailing={money(q.deposit)}
                      selected={paymentChoice === "deposit"}
                      onPress={() => setPaymentChoice("deposit")}
                    />
                    <Option
                      title="Pay in full upfront"
                      detail="Nothing owed at your appointment"
                      trailing={money(q.total)}
                      selected={paymentChoice === "full"}
                      onPress={() => {
                        setPaymentChoice("full");
                        setSaveCardOnFile(false);
                      }}
                    />
                  </View>
                  {paymentChoice === "deposit" ? (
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
                    q.lines.map((line) => <SummaryRow key={line.label} label={line.label} value={money(line.amount)} />)
                  )}
                  {q.travelPending ? <SummaryRow label="Mobile visit travel" value={`+${money(rules.travelUnder)} or +${money(rules.travelOver)}`} /> : null}
                  {when ? <SummaryRow label="When" value={when} /> : null}
                  {q.needsChoice ? null : (
                    <>
                      <Hairline />
                      <SummaryRow strong label="Estimated total" value={`${q.from ? "From " : ""}${money(q.total)}`} />
                      <SummaryRow label={paymentChoice === "full" ? "Due now (in full)" : "Deposit due now"} value={money(dueNow)} />
                      <SummaryRow label="Balance after visit" value={`${q.from && remainingAfter > 0 ? "From " : ""}${money(remainingAfter)}`} />
                    </>
                  )}
                </View>
              ) : null}
              <PillButton label={paymentChoice === "full" ? "Review appointment & full payment" : "Review appointment & deposit"} onPress={review} />
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
