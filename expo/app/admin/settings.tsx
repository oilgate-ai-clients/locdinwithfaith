import { router } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Field, Group, LoadFailed, Loading, Nothing, Panel, Problem } from "@/components/admin";
import { Toggle } from "@/components/native";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { readAdminEmailAllowed } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { weeklyHours } from "@/lib/catalog";
import { useWideStyle } from "@/lib/layout";
import { clockLabel, DAY_NAMES, DAY_ORDER, hoursToSaved, parseHours, parseRules, type WeekHours } from "@/lib/studio";
import {
  type AdminNotificationsConfig,
  adminNotificationsFrom,
  type Business,
  businessFrom,
  DEFAULT_ADMIN_NOTIFICATIONS,
  DEFAULT_VISIBILITY,
  PAYMENT_METHODS,
  paymentsFrom,
  type PublicVisibility,
  SETTING,
  visibilityFrom,
} from "@/lib/studio-context";
import { cn } from "@/lib/utils";

const BUSINESS_FIELDS: { key: keyof Business; label: string }[] = [
  { key: "name", label: "Business name" },
  { key: "street", label: "Main studio street address" },
  { key: "city", label: "City, state and ZIP" },
  { key: "phone", label: "Phone and Zelle number" },
  { key: "instagram", label: "Business Instagram" },
  { key: "personalInstagram", label: "Personal Instagram" },
];

/** Full 24-hour day (12:00 AM to 11:45 PM, zero 8:00 AM floor). */
const HOUR_SLOTS = [...Array.from({ length: 48 }, (_, i) => i * 30), 1425];

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const auth = useAuth();
  const toast = useToast();
  const wide = useWideStyle(960);

  const [business, setBusiness] = useState<Business>(businessFrom({}));
  const [visibility, setVisibility] = useState<PublicVisibility>(DEFAULT_VISIBILITY);
  const [notif, setNotif] = useState<AdminNotificationsConfig>(DEFAULT_ADMIN_NOTIFICATIONS);
  const [week, setWeek] = useState<WeekHours>({});
  const [notice, setNotice] = useState("4");
  const [windowDays, setWindowDays] = useState("60");
  const [payments, setPayments] = useState<string[]>([...PAYMENT_METHODS]);
  const [check, setCheck] = useState("");
  const [checked, setChecked] = useState<string | undefined>();
  const [problems, setProblems] = useState<Record<string, string | undefined>>({});

  useEffect(() => {
    if (admin.loading || admin.failed) return;
    const s = admin.settings;
    setBusiness(businessFrom(s));
    setVisibility(visibilityFrom(s));
    setNotif(adminNotificationsFrom(s));
    setWeek(parseHours(s[SETTING.hours]));
    const rules = parseRules(s[SETTING.rules]);
    setNotice(String(rules.noticeHours));
    setWindowDays(String(rules.windowDays));
    setPayments(paymentsFrom(s));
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

  function rulesValues(): Record<string, string> | string {
    const n = Number(notice);
    const w = Number(windowDays);
    if (!Number.isFinite(n) || n < 0 || n > 168) return "Minimum notice is a number of hours from 0 to 168.";
    if (!Number.isInteger(w) || w < 1 || w > 365) return "The booking window is a number of days from 1 to 365.";
    return { [SETTING.rules]: JSON.stringify({ ...parseRules(admin.settings[SETTING.rules]), noticeHours: n, windowDays: w }) };
  }

  async function checkEmail() {
    if (!auth.isAdmin) {
      setChecked("Only studio admins can check the admin list.");
      return;
    }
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
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 24 }]}>
        <Panel className="gap-stack py-item">
          <Text className="font-body-semibold text-[15px] text-card-foreground">Moved to dedicated tabs</Text>
          <View className="flex-row flex-wrap gap-stack">
            <Button variant="tinted" onPress={() => router.replace("/admin/calendar")}>Location Schedule (Calendar)</Button>
            <Button variant="tinted" onPress={() => router.replace("/admin/communications")}>Message Templates (Communications)</Button>
            <Button variant="tinted" onPress={() => router.push("/admin/decisions")}>Launch Decisions</Button>
          </View>
        </Panel>

        <Group title="Business Info">
          {BUSINESS_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} value={business[f.key]} onChangeText={(t) => setBusiness({ ...business, [f.key]: f.key.includes("nstagram") ? t.replace(/^@/, "").trim() : t })} autoCapitalize={f.key.includes("nstagram") ? "none" : "words"} />
          ))}
          <Problem>{problems.business}</Problem>
          <Button variant="tinted" onPress={() => save("business", business.name.trim() && business.phone.trim() ? { [SETTING.business]: JSON.stringify(business) } : "The business needs a name and a phone number.", "Business info saved")}>
            Save business info
          </Button>
        </Group>

        <Group title="Public visibility">
          <Panel>
            <Toggle label="Show street address publicly" value={visibility.showAddress} onChange={(v) => setVisibility({ ...visibility, showAddress: v })} />
            <Toggle label="Show phone number publicly" value={visibility.showPhone} onChange={(v) => setVisibility({ ...visibility, showPhone: v })} />
            <Toggle label="Show hours publicly" value={visibility.showHours} onChange={(v) => setVisibility({ ...visibility, showHours: v })} />
            <Toggle label="Show business Instagram" value={visibility.showBusinessInstagram} onChange={(v) => setVisibility({ ...visibility, showBusinessInstagram: v })} />
            <Toggle label="Show personal Instagram" value={visibility.showPersonalInstagram} onChange={(v) => setVisibility({ ...visibility, showPersonalInstagram: v })} />
          </Panel>
          <Problem>{problems.visibility}</Problem>
          <Button variant="tinted" onPress={() => save("visibility", { [SETTING.visibility]: JSON.stringify(visibility) }, "Visibility settings saved")}>
            Save visibility
          </Button>
        </Group>

        <Group title="Admin notifications">
          <Panel className="gap-stack py-item">
            <Toggle label="Email me on new booking" value={notif.emailOnNewBooking} onChange={(v) => setNotif({ ...notif, emailOnNewBooking: v })} />
            <Toggle label="Text me on new booking" value={notif.smsOnNewBooking} onChange={(v) => setNotif({ ...notif, smsOnNewBooking: v })} />
            <Toggle label="Email me on new review" value={notif.emailOnReview} onChange={(v) => setNotif({ ...notif, emailOnReview: v })} />
            <Toggle label="Daily morning schedule summary" value={notif.dailyDigest} onChange={(v) => setNotif({ ...notif, dailyDigest: v })} />
            <Field label="Alert email address" value={notif.notifyEmail} onChangeText={(t) => setNotif({ ...notif, notifyEmail: t })} keyboardType="email-address" autoCapitalize="none" placeholder={auth.email || "you@example.com"} />
            <Field label="Alert phone number" value={notif.notifyPhone} onChangeText={(t) => setNotif({ ...notif, notifyPhone: t })} keyboardType="phone-pad" />
          </Panel>
          <Problem>{problems.notifications}</Problem>
          <Button variant="tinted" onPress={() => save("notifications", { [SETTING.adminNotifications]: JSON.stringify(notif) }, "Notification settings saved")}>
            Save notification settings
          </Button>
        </Group>

        <Group title="Hours (tap to pick)">
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Phoenix time. A service has to fit in full inside the day&apos;s hours.</Text>
          {DAY_ORDER.map((d) => {
            const h = week[d];
            const openVal = h?.open ?? weeklyHours[d].open;
            const closeVal = h?.close ?? weeklyHours[d].close;
            return (
              <Panel key={d} className="gap-stack py-item">
                <Toggle
                  label={DAY_NAMES[d]}
                  detail={h ? `${clockLabel(openVal)} – ${clockLabel(closeVal)}` : "Closed"}
                  value={Boolean(h)}
                  onChange={(v) => setWeek({ ...week, [d]: v ? { open: openVal, close: closeVal } : undefined })}
                />
                {h ? (
                  <View className="gap-stack">
                    <Text className="text-[12px] text-muted-foreground">Open: {clockLabel(openVal)}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {HOUR_SLOTS.filter((m) => m < closeVal).map((m) => (
                        <Pressable key={`so-${d}-${m}`} onPress={() => setWeek({ ...week, [d]: { open: m, close: closeVal } })} className={cn("min-h-[34px] items-center justify-center rounded-full border-hairline px-item", openVal === m ? "border-primary bg-primary" : "border-foreground/20 bg-background")}>
                          <Text className={cn("text-[12px] font-body-medium", openVal === m ? "text-primary-foreground" : "text-foreground")}>{clockLabel(m, true)}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                    <Text className="text-[12px] text-muted-foreground">Close: {clockLabel(closeVal)}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {HOUR_SLOTS.filter((m) => m > openVal).map((m) => (
                        <Pressable key={`sc-${d}-${m}`} onPress={() => setWeek({ ...week, [d]: { open: openVal, close: m } })} className={cn("min-h-[34px] items-center justify-center rounded-full border-hairline px-item", closeVal === m ? "border-primary bg-primary" : "border-foreground/20 bg-background")}>
                          <Text className={cn("text-[12px] font-body-medium", closeVal === m ? "text-primary-foreground" : "text-foreground")}>{clockLabel(m, true)}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                ) : null}
              </Panel>
            );
          })}
          <Problem>{problems.hours}</Problem>
          <Button variant="tinted" onPress={() => save("hours", { [SETTING.hours]: hoursToSaved(week) }, "Hours saved")}>
            Save hours
          </Button>
        </Group>

        <Group title="Booking rules">
          <Field label="Minimum notice, in hours" value={notice} onChangeText={setNotice} keyboardType="number-pad" />
          <Field label="How far ahead clients can book, in days" value={windowDays} onChangeText={setWindowDays} keyboardType="number-pad" />
          <Nothing>Deposits are set per service under Services, and Mobile Visit travel fees live at the bottom of Services.</Nothing>
          <Problem>{problems.rules}</Problem>
          <Button variant="tinted" onPress={() => save("rules", rulesValues(), "Booking rules saved")}>
            Save booking rules
          </Button>
        </Group>

        <Group title="Payment methods">
          <Panel>
            {PAYMENT_METHODS.map((m) => (
              <Toggle key={m} label={m} value={payments.includes(m)} onChange={(v) => setPayments(v ? [...payments, m] : payments.filter((x) => x !== m))} />
            ))}
          </Panel>
          <Problem>{problems.payments}</Problem>
          <Button variant="tinted" onPress={() => save("payments", payments.length ? { [SETTING.payments]: JSON.stringify(payments) } : "Keep at least one way to pay.", "Payment methods saved")}>
            Save payment methods
          </Button>
        </Group>

        {auth.isAdmin ? (
          <Group title="Admin access">
            <Text className="text-[15px] leading-[21px] text-foreground">You are signed in as {auth.email}, which is on the studio admin list.</Text>
            <Field label="Check another email" value={check} onChangeText={setCheck} keyboardType="email-address" autoCapitalize="none" />
            {checked ? <Text accessibilityLiveRegion="polite" className="font-body-medium text-[15px] leading-[21px] text-foreground">{checked}</Text> : null}
            <Button variant="tinted" onPress={checkEmail}>
              Check
            </Button>
          </Group>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
