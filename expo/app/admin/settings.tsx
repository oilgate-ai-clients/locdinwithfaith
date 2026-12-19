import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Field, Group, LoadFailed, Loading, Nothing, Problem } from "@/components/admin";
import { Toggle } from "@/components/native";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { readAdminEmailAllowed } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useWideStyle } from "@/lib/layout";
import { clockLabel, DAY_NAMES, DAY_ORDER, hoursToSaved, parseClock, parseHours, parseJson, parseRules, type WeekHours } from "@/lib/studio";
import { type Business, businessFrom, DEFAULT_LOCATION_SCHEDULE, type LocationSchedule, locationScheduleFrom, PAYMENT_METHODS, paymentsFrom, SETTING } from "@/lib/studio-context";
import { weeklyHours } from "@/lib/catalog";

const TEMPLATES = [
  { key: "emailConfirmed", label: "Email: appointment confirmed", initial: "Hi {name}, your {service} with Faith is confirmed for {time}. Your {deposit} deposit goes toward your total. See you at {address}." },
  { key: "emailReminder", label: "Email: reminder", initial: "Hi {name}, a reminder of your {service} with Faith on {time}. Need to change it? Reply at least 24 hours ahead." },
  { key: "smsConfirmed", label: "Text: appointment confirmed", initial: "Loc'd In with Faith: {name}, you're confirmed for {service} on {time}." },
  { key: "smsReminder", label: "Text: reminder", initial: "Loc'd In with Faith: reminder of your {service} on {time}. Reply to this number with any changes." },
] as const;
type TemplateKey = (typeof TEMPLATES)[number]["key"];

const BUSINESS_FIELDS: { key: keyof Business; label: string }[] = [
  { key: "name", label: "Business name" },
  { key: "street", label: "Street address" },
  { key: "city", label: "City, state and ZIP" },
  { key: "phone", label: "Phone and Zelle number" },
  { key: "instagram", label: "Business Instagram" },
  { key: "personalInstagram", label: "Personal Instagram" },
];

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const auth = useAuth();
  const toast = useToast();
  const wide = useWideStyle();
  const [business, setBusiness] = useState<Business>(businessFrom({}));
  const [locSched, setLocSched] = useState<LocationSchedule>(DEFAULT_LOCATION_SCHEDULE);
  const [days, setDays] = useState<Record<number, { open: boolean; start: string; end: string }>>({});
  const [notice, setNotice] = useState("4");
  const [windowDays, setWindowDays] = useState("60");
  const [payments, setPayments] = useState<string[]>([...PAYMENT_METHODS]);
  const [templates, setTemplates] = useState<Record<TemplateKey, string>>(Object.fromEntries(TEMPLATES.map((t) => [t.key, t.initial])) as Record<TemplateKey, string>);
  const [check, setCheck] = useState("");
  const [checked, setChecked] = useState<string | undefined>();
  const [problems, setProblems] = useState<Record<string, string | undefined>>({});

  useEffect(() => {
    if (admin.loading || admin.failed) return;
    const s = admin.settings;
    setBusiness(businessFrom(s));
    setLocSched(locationScheduleFrom(s));
    const week = parseHours(s[SETTING.hours]);
    setDays(Object.fromEntries(DAY_ORDER.map((d) => [d, { open: Boolean(week[d]), start: clockLabel((week[d] ?? weeklyHours[d]).open), end: clockLabel((week[d] ?? weeklyHours[d]).close) }])));
    const rules = parseRules(s[SETTING.rules]);
    setNotice(String(rules.noticeHours));
    setWindowDays(String(rules.windowDays));
    setPayments(paymentsFrom(s));
    const saved = parseJson<Partial<Record<TemplateKey, string>>>(s[SETTING.templates], {});
    setTemplates(Object.fromEntries(TEMPLATES.map((t) => [t.key, saved[t.key] ?? t.initial])) as Record<TemplateKey, string>);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin.loading, admin.failed]);

  async function save(section: string, values: Record<string, string> | string, done: string) {
    if (typeof values === "string") return setProblems((p) => ({ ...p, [section]: values }));
    setProblems((p) => ({ ...p, [section]: undefined }));
    try {
      await admin.saveSetting(values);
      toast.show({ message: done, symbol: "checkmark.circle" });
    } catch {
      setProblems((p) => ({ ...p, [section]: "That could not be saved. Check your connection and try again." }));
    }
  }

  function hoursValues(): Record<string, string> | string {
    const week: WeekHours = {};
    for (const d of DAY_ORDER) {
      const day = days[d];
      const open = parseClock(day?.start ?? "");
      const close = parseClock(day?.end ?? "");
      if (!day?.open) {
        week[d] = undefined;
        continue;
      }
      if (open === undefined || close === undefined) return `Write ${DAY_NAMES[d]}'s times like 8:00 AM and 11:30 PM.`;
      if (close <= open) return `${DAY_NAMES[d]} has to close after it opens.`;
      if (open % 15 || close % 15) return `${DAY_NAMES[d]}'s times have to fall on a quarter hour.`;
      week[d] = { open, close };
    }
    return { [SETTING.hours]: hoursToSaved(week) };
  }

  function rulesValues(): Record<string, string> | string {
    const n = Number(notice);
    const w = Number(windowDays);
    if (!Number.isFinite(n) || n < 0 || n > 168) return "Minimum notice is a number of hours from 0 to 168.";
    if (!Number.isInteger(w) || w < 1 || w > 365) return "The booking window is a number of days from 1 to 365.";
    return { [SETTING.rules]: JSON.stringify({ ...parseRules(admin.settings[SETTING.rules]), noticeHours: n, windowDays: w }) };
  }

  async function checkEmail() {
    const email = check.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setChecked("Enter an email address to check.");
    try {
      setChecked((await readAdminEmailAllowed(email)) ? `${email} is on the studio admin list.` : `${email} is not on the studio admin list.`);
    } catch {
      setChecked("The list could not be checked. Try again.");
    }
  }

  if (admin.loading) return <View style={wide} className="p-margin"><Loading rows={6} /></View>;
  if (admin.failed) return <View style={wide} className="p-margin"><LoadFailed what="The studio's settings" onRetry={admin.reload} /></View>;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 32 }]}>
        <Group title="Business">
          {BUSINESS_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} value={business[f.key]} onChangeText={(t) => setBusiness({ ...business, [f.key]: f.key.includes("nstagram") ? t.replace(/^@/, "").trim() : t })} autoCapitalize={f.key.includes("nstagram") ? "none" : "words"} />
          ))}
          <Problem>{problems.business}</Problem>
          <Button variant="tinted" onPress={() => save("business", business.name.trim() && business.phone.trim() ? { [SETTING.business]: JSON.stringify(business) } : "The business needs a name and a phone number.", "Business info saved")}>
            Save business info
          </Button>
        </Group>

        <Group title="Hours">
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Phoenix time. A service has to fit in full inside the day's hours.</Text>
          {DAY_ORDER.map((d) => {
            const day = days[d] ?? { open: false, start: "", end: "" };
            const set = (patch: Partial<typeof day>) => setDays({ ...days, [d]: { ...day, ...patch } });
            return (
              <View key={d} className="gap-stack">
                <Toggle label={DAY_NAMES[d]} detail={day.open ? undefined : "Closed"} value={day.open} onChange={(v) => set({ open: v })} />
                {day.open ? (
                  <View className="flex-row gap-item">
                    <View className="flex-1">
                      <Field label={`${DAY_NAMES[d]} opens`} value={day.start} onChangeText={(t) => set({ start: t })} autoCapitalize="characters" />
                    </View>
                    <View className="flex-1">
                      <Field label={`${DAY_NAMES[d]} closes`} value={day.end} onChangeText={(t) => set({ end: t })} autoCapitalize="characters" />
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })}
          <Problem>{problems.hours}</Problem>
          <Button variant="tinted" onPress={() => save("hours", hoursValues(), "Hours saved")}>
            Save hours
          </Button>
        </Group>

        <Group title="Location schedule (Studio vs. Home)">
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Default studio: {business.street}, {business.city}. Toggle a weekday on for Home studio to route mobile travel estimates from your home address below.</Text>
          <Field label="Home studio address (optional until set)" value={locSched.homeAddress} onChangeText={(t) => setLocSched({ ...locSched, homeAddress: t })} placeholder="Leave blank to default to Central Phoenix Studio" autoComplete="street-address" />
          {DAY_ORDER.map((d) => {
            const isHome = locSched.dayLocations[d] === "home";
            return <Toggle key={`loc-${d}`} label={DAY_NAMES[d]} detail={isHome ? (locSched.homeAddress.trim() || "Home studio (address not set yet)") : `${business.street}, ${business.city}`} value={isHome} onChange={(v) => setLocSched({ ...locSched, dayLocations: { ...locSched.dayLocations, [d]: v ? "home" : "studio" } })} />;
          })}
          <Problem>{problems.locationSchedule}</Problem>
          <Button variant="tinted" onPress={() => save("locationSchedule", { [SETTING.locationSchedule]: JSON.stringify(locSched) }, "Location schedule saved")}>Save location schedule</Button>
        </Group>

        <Group title="Booking rules">
          <Field label="Minimum notice, in hours" value={notice} onChangeText={setNotice} keyboardType="number-pad" />
          <Field label="How far ahead clients can book, in days" value={windowDays} onChangeText={setWindowDays} keyboardType="number-pad" />
          <Nothing>Start times are 30 minutes apart for services under 3 hours and on the hour from 3 hours up. Deposits are set per service under Services, and go toward the client's total.</Nothing>
          <Nothing>Mobile travel: a drive under 1,800 seconds from Central Phoenix is the lower fee, 1,800 seconds or more the higher one, decided before the time is rounded. Changing the address clears the quote, and a client can always pick their own tier. The two fees are set under Services, on Mobile Visit.</Nothing>
          <Problem>{problems.rules}</Problem>
          <Button variant="tinted" onPress={() => save("rules", rulesValues(), "Booking rules saved")}>
            Save booking rules
          </Button>
        </Group>

        <Group title="Payment methods">
          <View>
            {PAYMENT_METHODS.map((m) => (
              <Toggle key={m} label={m} value={payments.includes(m)} onChange={(v) => setPayments(v ? [...payments, m] : payments.filter((x) => x !== m))} />
            ))}
          </View>
          <Problem>{problems.payments}</Problem>
          <Button variant="tinted" onPress={() => save("payments", payments.length ? { [SETTING.payments]: JSON.stringify(payments) } : "Keep at least one way to pay.", "Payment methods saved")}>
            Save payment methods
          </Button>
        </Group>

        <Group title="Messages to clients">
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Your wording for each message. {"{name}"}, {"{service}"}, {"{time}"}, {"{deposit}"} and {"{address}"} are filled in for each client. Nothing is sent from this app.</Text>
          {TEMPLATES.map((t) => (
            <Field key={t.key} label={t.label} value={templates[t.key]} onChangeText={(v) => setTemplates({ ...templates, [t.key]: v })} multiline className="min-h-[96px]" textAlignVertical="top" maxLength={t.key.startsWith("sms") ? 320 : 1200} />
          ))}
          <Problem>{problems.templates}</Problem>
          <Button variant="tinted" onPress={() => save("templates", { [SETTING.templates]: JSON.stringify(templates) }, "Messages saved")}>
            Save messages
          </Button>
        </Group>

        <Group title="Admin access">
          <Text className="text-[15px] leading-[21px] text-foreground">You are signed in as {auth.email}, which is on the studio admin list.</Text>
          <Field label="Check another email" value={check} onChangeText={setCheck} keyboardType="email-address" autoCapitalize="none" />
          {checked ? <Text accessibilityLiveRegion="polite" className="font-body-medium text-[15px] leading-[21px] text-foreground">{checked}</Text> : null}
          <Button variant="tinted" onPress={checkEmail}>
            Check
          </Button>
        </Group>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
