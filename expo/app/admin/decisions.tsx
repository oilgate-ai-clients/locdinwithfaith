import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, Field, LoadFailed, Loading, Problem } from "@/components/admin";
import { LOGO_CHOICES, LogoMark, PillButton } from "@/components/brand";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { readDecisionAnswers, saveDecisionAnswer } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  type AiTonePreset,
  type AppDecisions,
  countDecisions,
  DEFAULT_DECISIONS,
  type DefaultDepositMode,
  parseDecisions,
  type PolicyDepositRule,
  type PolicyGracePeriod,
  type PolicyNoticeWindow,
  type TipReviewTiming,
} from "@/lib/decisions";
import { useWideStyle } from "@/lib/layout";
import { parseRules } from "@/lib/studio";
import { locationScheduleFrom, SETTING, useStudio, visibilityFrom } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { night, useThemeColors } from "@/lib/theme";
import { useLoad } from "@/lib/use-load";
import { cn } from "@/lib/utils";

const NO_OUTLINE = Platform.OS === "web" ? ({ outlineStyle: "none", outlineWidth: 0 } as object) : undefined;

const LOGO_GROUPS = ["All", "Signature & Flyer", "Editorial & Luxury", "Marks & Emblems", "Modern & Minimal"] as const;
type LogoFilter = (typeof LOGO_GROUPS)[number];

function DecisionCard({
  num,
  title,
  subtitle,
  decided,
  saving,
  children,
}: {
  num: number;
  title: string;
  subtitle: string;
  decided: boolean;
  saving: boolean;
  children: React.ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <View className="gap-item rounded-card border-hairline border-foreground/15 bg-card p-inset">
      <View className="flex-row items-start justify-between gap-item">
        <View className="flex-1 gap-[2px]">
          <Text className="font-body-semibold text-[11px] uppercase tracking-[1px] text-muted-foreground">
            Decision {num} of 8
          </Text>
          <Text accessibilityRole="header" className="font-display text-[24px] leading-[28px] text-card-foreground">
            {title}
          </Text>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">{subtitle}</Text>
        </View>
        <View
          className="rounded-full px-[10px] py-[4px]"
          style={{
            backgroundColor: saving
              ? `${colors.primary}22`
              : decided
                ? colors.primary
                : `${colors.foreground}12`,
          }}
        >
          <Text
            className="font-body-bold text-[11px] leading-[14px]"
            style={{ color: saving ? colors.primary : decided ? colors.primaryForeground : colors.mutedForeground }}
          >
            {saving ? "Saving…" : decided ? "Decided" : "Pending"}
          </Text>
        </View>
      </View>
      {children}
    </View>
  );
}

function ToggleRow({
  label,
  hint,
  value,
  onValueChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
}) {
  const colors = useThemeColors();
  return (
    <View className="min-h-[48px] flex-row items-center justify-between gap-item py-[4px]">
      <View className="flex-1">
        <Text className="font-body-medium text-[15px] text-card-foreground">{label}</Text>
        {hint ? <Text className="text-[12px] leading-[17px] text-muted-foreground">{hint}</Text> : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: `${colors.foreground}25`, true: colors.primary }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

function HeaderPreview({ logoId, dark }: { logoId: string; dark: boolean }) {
  const bg = dark ? "#0E0A0D" : "#FDF6F9";
  const ink = dark ? night.ink : "#12080D";
  return (
    <View
      className="flex-1 min-w-[260px] rounded-control border-hairline border-foreground/15 px-item"
      style={{ backgroundColor: bg, height: 50, position: "relative", justifyContent: "center" }}
    >
      <View style={{ position: "absolute", left: 10, top: 0, bottom: 0, justifyContent: "center" }}>
        <SymbolView {...symbolProps("chevron.left")} size={18} tintColor={ink} />
      </View>
      <View style={{ position: "absolute", left: 40, right: 40, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
        <LogoMark logoId={logoId} height={34} onNight={dark} />
      </View>
      <View style={{ position: "absolute", right: 10, top: 0, bottom: 0, justifyContent: "center" }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: night.pink, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: night.solid }} className="font-body-bold text-[11px] leading-[13px]">O</Text>
        </View>
      </View>
    </View>
  );
}

/** Studio Admin Full Interactive Decisions Hub (8 live persisted cards + 24 unique logo lockups). */
export default function DecisionsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const studio = useStudio();
  const auth = useAuth();
  const toast = useToast();
  const colors = useThemeColors();
  const wide = useWideStyle(980);

  const answers = useLoad(readDecisionAnswers, []);
  const [decisions, setDecisions] = useState<AppDecisions>(DEFAULT_DECISIONS);
  const [logoFilter, setLogoFilter] = useState<LogoFilter>("All");
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | undefined>();
  const [studioAddrDraft, setStudioAddrDraft] = useState(DEFAULT_DECISIONS.address.studioAddress);
  const [homeAddrDraft, setHomeAddrDraft] = useState(DEFAULT_DECISIONS.address.homeAddress);
  const [travelUnderDraft, setTravelUnderDraft] = useState(String(DEFAULT_DECISIONS.hoursTravel.travelUnder));
  const [travelOverDraft, setTravelOverDraft] = useState(String(DEFAULT_DECISIONS.hoursTravel.travelOver));
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (admin.loading || hydratedRef.current) return;
    hydratedRef.current = true;
    const explicitLogo =
      (admin.settings[SETTING.brandLogoKey] ?? "").trim() ||
      (admin.settings[SETTING.activeLogo] ?? "").trim() ||
      (typeof answers.data?.active_logo === "string" ? answers.data.active_logo.trim() : "");
    const parsed = parseDecisions(admin.settings[SETTING.decisions], explicitLogo || undefined);
    setDecisions(parsed);
    setStudioAddrDraft(parsed.address.studioAddress);
    setHomeAddrDraft(parsed.address.homeAddress);
    setTravelUnderDraft(String(parsed.hoursTravel.travelUnder));
    setTravelOverDraft(String(parsed.hoursTravel.travelOver));
  }, [admin.loading, admin.settings, answers.data]);

  async function persist(
    key: keyof AppDecisions,
    next: AppDecisions,
    extraSettings: Record<string, string> = {},
    toastMsg = "Decision saved",
    answerPayload?: Record<string, unknown>,
  ) {
    setDecisions(next);
    setSavingKey(key);
    setProblem(undefined);
    try {
      await admin.saveSetting({
        [SETTING.decisions]: JSON.stringify(next),
        ...extraSettings,
      });
      await saveDecisionAnswer(
        key,
        (answerPayload ?? next[key]) as unknown as import("@/integrations/supabase/types").Json & object,
        auth.email,
      ).catch(() => undefined);
      toast.show({ message: toastMsg, symbol: "checkmark.circle" });
    } catch {
      setProblem("Could not save to studio settings. Check your connection and try again.");
    } finally {
      setSavingKey(null);
    }
  }

  const nowIso = () => new Date().toISOString();
  const { decided, pending, total, status } = countDecisions(decisions);
  const pct = Math.round((decided / total) * 100);
  const filteredLogos =
    logoFilter === "All" ? LOGO_CHOICES : LOGO_CHOICES.filter((l) => l.group === logoFilter);
  const activeLogoMeta = LOGO_CHOICES.find((l) => l.id === decisions.logo.brandLogoKey) ?? LOGO_CHOICES[0];

  if (admin.loading) return <View style={wide} className="p-margin"><Loading rows={6} /></View>;
  if (admin.failed) return <View style={wide} className="p-margin"><LoadFailed what="Studio decisions" onRetry={admin.reload} /></View>;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 14, paddingBottom: insets.bottom + 44, gap: 20 }]}
    >
      {/* Top Progress Summary */}
      <View className="gap-stack rounded-card border-hairline border-primary/25 bg-card p-inset">
        <View className="flex-row flex-wrap items-center justify-between gap-item">
          <View className="flex-1 min-w-[200px]">
            <Text accessibilityRole="header" className="font-display text-[32px] leading-[36px] text-card-foreground">
              Owner Decisions
            </Text>
            <Text className="text-[14px] leading-[20px] text-muted-foreground">
              Tap any option to save straight to your live site settings.
            </Text>
          </View>
          <View className="flex-row items-center gap-stack">
            <View className="rounded-full bg-primary px-item py-[5px]">
              <Text className="font-body-bold text-[12px] text-primary-foreground">{decided} Decided</Text>
            </View>
            <View className="rounded-full border-hairline border-foreground/25 px-item py-[5px]">
              <Text className="font-body-semibold text-[12px] text-foreground">{pending} Pending</Text>
            </View>
          </View>
        </View>
        <View className="h-[8px] w-full overflow-hidden rounded-full bg-muted">
          <View style={{ width: `${Math.max(4, pct)}%`, height: "100%", borderRadius: 999, backgroundColor: colors.primary }} />
        </View>
        <Problem>{problem}</Problem>
      </View>

      {/* 1. Brand Logo Pick (24 unique logos) */}
      <DecisionCard
        num={1}
        title="Brand Logo Pick"
        subtitle={`Choose from ${LOGO_CHOICES.length} unique logo lockups. Selected: ${activeLogoMeta.name}.`}
        decided={status.logo}
        saving={savingKey === "logo"}
      >
        <Text className="font-body-semibold text-[12px] uppercase tracking-[0.8px] text-muted-foreground">
          Live Header Preview
        </Text>
        <View className="flex-row flex-wrap gap-item">
          <HeaderPreview logoId={decisions.logo.brandLogoKey} dark={false} />
          <HeaderPreview logoId={decisions.logo.brandLogoKey} dark />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
          {LOGO_GROUPS.map((g) => {
            const active = logoFilter === g;
            const count = g === "All" ? LOGO_CHOICES.length : LOGO_CHOICES.filter((l) => l.group === g).length;
            return (
              <Pressable
                key={g}
                accessibilityRole="button"
                onPress={() => setLogoFilter(g)}
                style={NO_OUTLINE}
                className={cn(
                  "min-h-[38px] items-center justify-center rounded-full border-hairline px-item active:opacity-70",
                  active ? "border-primary bg-primary" : "border-foreground/25 bg-background",
                )}
              >
                <Text className={cn("font-body-semibold text-[12px]", active ? "text-primary-foreground" : "text-foreground")}>
                  {g} ({count})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View className="flex-row flex-wrap gap-item">
          {filteredLogos.map((choice) => {
            const active = decisions.logo.brandLogoKey === choice.id;
            return (
              <Pressable
                key={choice.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                aria-checked={active}
                onPress={() => {
                  const next: AppDecisions = {
                    ...decisions,
                    logo: { brandLogoKey: choice.id, decidedAt: nowIso() },
                  };
                  void persist(
                    "logo",
                    next,
                    { [SETTING.activeLogo]: choice.id, [SETTING.brandLogoKey]: choice.id },
                    `Logo updated: ${choice.name}`,
                    { brandLogoKey: choice.id, name: choice.name },
                  );
                  void saveDecisionAnswer("active_logo", choice.id, auth.email).catch(() => undefined);
                }}
                style={NO_OUTLINE}
                className={cn(
                  "min-w-[260px] flex-1 basis-[46%] gap-stack rounded-card border-[1.5px] bg-background p-item active:opacity-80",
                  active ? "border-primary" : "border-foreground/15",
                )}
              >
                <View className="flex-row items-center justify-between gap-stack">
                  <View className="flex-1">
                    <Text className="font-body-semibold text-[14px] text-foreground">{choice.name}</Text>
                    <Text className="text-[11px] text-muted-foreground">{choice.group}</Text>
                  </View>
                  {active ? (
                    <View className="rounded-full bg-primary px-[8px] py-[2px]">
                      <Text className="font-body-bold text-[10px] text-primary-foreground">Active</Text>
                    </View>
                  ) : null}
                </View>
                <View className="flex-row gap-[8px]">
                  <View className="flex-1 items-center justify-center rounded-control bg-[#FDF6F9] px-[6px] py-[8px]">
                    <LogoMark logoId={choice.id} height={30} onNight={false} />
                  </View>
                  <View className="flex-1 items-center justify-center rounded-control bg-[#0E0A0D] px-[6px] py-[8px]">
                    <LogoMark logoId={choice.id} height={30} onNight />
                  </View>
                </View>
                <Text numberOfLines={2} className="text-[12px] leading-[16px] text-muted-foreground">
                  {choice.note}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </DecisionCard>

      {/* 2. Public Address & Privacy */}
      <DecisionCard
        num={2}
        title="Public Address & Privacy"
        subtitle="Decide whether the exact street address is public or only shared after a booking is confirmed."
        decided={status.address}
        saving={savingKey === "address"}
      >
        <Chips
          label="Public address display"
          value={decisions.address.mode}
          options={[
            { label: "Show 17 West Vernon Ave publicly", value: "public" },
            { label: 'Show "Home Studio · Central Phoenix" publicly', value: "private_area" },
          ]}
          onChange={(mode) => {
            const next: AppDecisions = {
              ...decisions,
              address: { ...decisions.address, mode, studioAddress: studioAddrDraft.trim() || decisions.address.studioAddress, homeAddress: homeAddrDraft.trim(), decidedAt: nowIso() },
            };
            const curVis = visibilityFrom(admin.settings);
            const curLoc = locationScheduleFrom(admin.settings);
            void persist(
              "address",
              next,
              {
                [SETTING.visibility]: JSON.stringify({ ...curVis, showAddress: true }),
                [SETTING.locationSchedule]: JSON.stringify({ ...curLoc, studioAddress: next.address.studioAddress, homeAddress: next.address.homeAddress }),
              },
              mode === "private_area" ? "Exact address hidden until after booking" : "Studio address set to public",
            );
          }}
        />
        <Text className="text-[12px] text-muted-foreground">
          {decisions.address.mode === "private_area"
            ? 'Public site shows "Home Studio · Central Phoenix — exact address sent after booking."'
            : `Public site displays ${studioAddrDraft || "17 West Vernon Ave, Phoenix, AZ"}.`}
        </Text>
        <View className="flex-row flex-wrap gap-item pt-[4px]">
          <View className="min-w-[220px] flex-1">
            <Field label="Studio address" value={studioAddrDraft} onChangeText={setStudioAddrDraft} placeholder="17 West Vernon Ave, Phoenix, AZ" />
          </View>
          <View className="min-w-[220px] flex-1">
            <Field label="Home Studio address (private until booked)" value={homeAddrDraft} onChangeText={setHomeAddrDraft} placeholder="Enter home studio street address" />
          </View>
        </View>
        <PillButton
          quiet
          label={savingKey === "address" ? "Saving addresses…" : "Save address settings"}
          disabled={savingKey === "address"}
          onPress={() => {
            const next: AppDecisions = {
              ...decisions,
              address: { ...decisions.address, studioAddress: studioAddrDraft.trim() || DEFAULT_DECISIONS.address.studioAddress, homeAddress: homeAddrDraft.trim(), decidedAt: nowIso() },
            };
            const curLoc = locationScheduleFrom(admin.settings);
            void persist("address", next, {
              [SETTING.locationSchedule]: JSON.stringify({ ...curLoc, studioAddress: next.address.studioAddress, homeAddress: next.address.homeAddress }),
            }, "Studio & Home addresses saved");
          }}
        />
      </DecisionCard>

      {/* 3. Payment & Deposit Rules */}
      <DecisionCard
        num={3}
        title="Payment & Deposit Rules"
        subtitle="Control what clients see at checkout and your default payment mode."
        decided={status.payments}
        saving={savingKey === "payments"}
      >
        <ToggleRow
          label="Deposit required at checkout"
          hint="Hold the slot only after a booking deposit is placed."
          value={decisions.payments.depositRequired}
          onValueChange={(depositRequired) => {
            const next: AppDecisions = { ...decisions, payments: { ...decisions.payments, depositRequired, decidedAt: nowIso() } };
            void persist("payments", next, {}, "Payment rule updated");
          }}
        />
        <ToggleRow
          label="Allow Pay in Full upfront"
          hint="Let clients pay the complete service total when booking."
          value={decisions.payments.allowPayInFull}
          onValueChange={(allowPayInFull) => {
            const next: AppDecisions = { ...decisions, payments: { ...decisions.payments, allowPayInFull, decidedAt: nowIso() } };
            void persist("payments", next, {}, "Pay in full setting updated");
          }}
        />
        <ToggleRow
          label="Allow Save Card on File (balance charged after visit)"
          hint="Lets clients save a card securely for easy remaining-balance checkout."
          value={decisions.payments.allowSaveCardOnFile}
          onValueChange={(allowSaveCardOnFile) => {
            const next: AppDecisions = { ...decisions, payments: { ...decisions.payments, allowSaveCardOnFile, decidedAt: nowIso() } };
            void persist("payments", next, {}, "Card-on-file option updated");
          }}
        />
        <View className="gap-inline pt-[4px]">
          <Text className="font-body-semibold text-[12px] text-muted-foreground">Default checkout option</Text>
          <Chips<DefaultDepositMode>
            label="Default checkout option"
            value={decisions.payments.defaultMode}
            options={[
              { label: "Deposit only", value: "deposit" },
              { label: "Pay in full", value: "full" },
              { label: "Save card on file", value: "card_on_file" },
            ]}
            onChange={(defaultMode) => {
              const next: AppDecisions = { ...decisions, payments: { ...decisions.payments, defaultMode, decidedAt: nowIso() } };
              void persist("payments", next, {}, "Default checkout mode saved");
            }}
          />
        </View>
      </DecisionCard>

      {/* 4. Post-Appointment Tip & Review Prompt */}
      <DecisionCard
        num={4}
        title="Post-Appointment Tip & Review Prompt"
        subtitle="Automatically invite happy clients to leave a tip and review after every completed visit."
        decided={status.tipReview}
        saving={savingKey === "tipReview"}
      >
        <ToggleRow
          label="Send Tip & Review prompt after visits"
          hint="Applies to both deposit and paid-in-full appointments."
          value={decisions.tipReview.enabled}
          onValueChange={(enabled) => {
            const next: AppDecisions = { ...decisions, tipReview: { ...decisions.tipReview, enabled, decidedAt: nowIso() } };
            void persist("tipReview", next, {}, enabled ? "Tip & review prompt enabled" : "Tip & review prompt paused");
          }}
        />
        <View className="gap-inline">
          <Text className="font-body-semibold text-[12px] text-muted-foreground">When to send the prompt</Text>
          <Chips<TipReviewTiming>
            label="Tip and review timing"
            value={decisions.tipReview.timing}
            options={[
              { label: "Right after visit", value: "immediate" },
              { label: "2 hours later", value: "2_hours" },
              { label: "Next morning", value: "next_morning" },
            ]}
            onChange={(timing) => {
              const next: AppDecisions = { ...decisions, tipReview: { ...decisions.tipReview, timing, decidedAt: nowIso() } };
              void persist("tipReview", next, {}, "Tip & review timing saved");
            }}
          />
        </View>
      </DecisionCard>

      {/* 5. Cancellation, Reschedule & Late Policy */}
      <DecisionCard
        num={5}
        title="Cancellation, Reschedule & Late Policy"
        subtitle="Set the rules shown on booking checkout and your policies page."
        decided={status.policies}
        saving={savingKey === "policies"}
      >
        <View className="gap-inline">
          <Text className="font-body-semibold text-[12px] text-muted-foreground">Reschedule / cancel notice window</Text>
          <Chips<PolicyNoticeWindow>
            label="Notice window"
            value={decisions.policies.noticeWindow}
            options={[
              { label: "24 hours", value: "24h" },
              { label: "48 hours", value: "48h" },
            ]}
            onChange={(noticeWindow) => {
              const next: AppDecisions = { ...decisions, policies: { ...decisions.policies, noticeWindow, decidedAt: nowIso() } };
              void persist("policies", next, {}, `Notice window set to ${noticeWindow}`);
            }}
          />
        </View>
        <View className="gap-inline">
          <Text className="font-body-semibold text-[12px] text-muted-foreground">Late arrival grace period</Text>
          <Chips<PolicyGracePeriod>
            label="Late grace period"
            value={decisions.policies.gracePeriod}
            options={[
              { label: "15 min", value: "15m" },
              { label: "30 min", value: "30m" },
            ]}
            onChange={(gracePeriod) => {
              const next: AppDecisions = { ...decisions, policies: { ...decisions.policies, gracePeriod, decidedAt: nowIso() } };
              void persist("policies", next, {}, `Grace period set to ${gracePeriod}`);
            }}
          />
        </View>
        <View className="gap-inline">
          <Text className="font-body-semibold text-[12px] text-muted-foreground">Deposit rule on cancellation</Text>
          <Chips<PolicyDepositRule>
            label="Deposit rule"
            value={decisions.policies.depositRule}
            options={[
              { label: "Transferable once", value: "transferable_once" },
              { label: "Non-refundable", value: "non_refundable" },
            ]}
            onChange={(depositRule) => {
              const next: AppDecisions = { ...decisions, policies: { ...decisions.policies, depositRule, decidedAt: nowIso() } };
              void persist("policies", next, {}, "Deposit rule updated");
            }}
          />
        </View>
      </DecisionCard>

      {/* 6. Client Messaging & Trust Stack */}
      <DecisionCard
        num={6}
        title="Client Messaging & Trust Stack"
        subtitle="Manage client reminders, Didit ID verification for new mobile visits, and your AI reply tone."
        decided={status.messaging}
        saving={savingKey === "messaging"}
      >
        <ToggleRow
          label="Email confirmations"
          hint="Send receipt & appointment details automatically by email."
          value={decisions.messaging.emailConfirmations}
          onValueChange={(emailConfirmations) => {
            const next: AppDecisions = { ...decisions, messaging: { ...decisions.messaging, emailConfirmations, decidedAt: nowIso() } };
            void persist("messaging", next, {}, "Email confirmations updated");
          }}
        />
        <ToggleRow
          label="SMS / Text reminders"
          hint="Send appointment reminders to opted-in phone numbers."
          value={decisions.messaging.smsReminders}
          onValueChange={(smsReminders) => {
            const next: AppDecisions = { ...decisions, messaging: { ...decisions.messaging, smsReminders, decidedAt: nowIso() } };
            void persist("messaging", next, {}, "SMS reminder setting updated");
          }}
        />
        <ToggleRow
          label="Didit ID check for new mobile clients"
          hint="Require lightweight identity verification before first house-call visit."
          value={decisions.messaging.diditIdCheckMobile}
          onValueChange={(diditIdCheckMobile) => {
            const next: AppDecisions = { ...decisions, messaging: { ...decisions.messaging, diditIdCheckMobile, decidedAt: nowIso() } };
            void persist("messaging", next, {}, "Didit ID check rule updated");
          }}
        />
        <View className="gap-inline pt-[4px]">
          <Text className="font-body-semibold text-[12px] text-muted-foreground">AI message tone preset</Text>
          <Chips<AiTonePreset>
            label="AI message tone"
            value={decisions.messaging.aiTone}
            options={[
              { label: "Bubbly & Warm", value: "bubbly_warm" },
              { label: "Luxury Minimal", value: "luxury_minimal" },
              { label: "Direct & Friendly", value: "direct_friendly" },
            ]}
            onChange={(aiTone) => {
              const next: AppDecisions = { ...decisions, messaging: { ...decisions.messaging, aiTone, decidedAt: nowIso() } };
              void persist("messaging", next, {}, "AI tone preset saved");
            }}
          />
        </View>
      </DecisionCard>

      {/* 7. Booking Hours & Mobile Travel Rules */}
      <DecisionCard
        num={7}
        title="Booking Hours & Mobile Travel Rules"
        subtitle="Confirm your weekly studio hours and mobile house-call travel fee tiers."
        decided={status.hoursTravel}
        saving={savingKey === "hoursTravel"}
      >
        <View className="gap-inline rounded-control bg-muted/40 p-item">
          <Text className="font-body-semibold text-[12px] uppercase tracking-[0.8px] text-muted-foreground">Current Hours</Text>
          {studio.hoursLines.map((line) => (
            <View key={line.days} className="flex-row justify-between gap-item">
              <Text className="font-body-medium text-[14px] text-foreground">{line.days}</Text>
              <Text className="text-[14px] text-muted-foreground">{line.time}</Text>
            </View>
          ))}
        </View>
        <ToggleRow
          label="Confirm studio hours look right"
          hint="Marks your published schedule verified for clients."
          value={decisions.hoursTravel.hoursConfirmed}
          onValueChange={(hoursConfirmed) => {
            const next: AppDecisions = {
              ...decisions,
              hoursTravel: {
                ...decisions.hoursTravel,
                hoursConfirmed,
                travelUnder: Math.max(0, Number(travelUnderDraft) || 0),
                travelOver: Math.max(0, Number(travelOverDraft) || 0),
                decidedAt: nowIso(),
              },
            };
            void persist("hoursTravel", next, {}, hoursConfirmed ? "Studio hours confirmed" : "Studio hours marked pending");
          }}
        />
        <View className="flex-row flex-wrap gap-item">
          <View className="min-w-[160px] flex-1">
            <Field label="Travel fee (< 30 min drive, $)" value={travelUnderDraft} onChangeText={setTravelUnderDraft} keyboardType="numeric" />
          </View>
          <View className="min-w-[160px] flex-1">
            <Field label="Travel fee (30+ min drive, $)" value={travelOverDraft} onChangeText={setTravelOverDraft} keyboardType="numeric" />
          </View>
        </View>
        <View className="flex-row flex-wrap gap-item">
          <View className="min-w-[180px] flex-1">
            <PillButton
              quiet
              label={savingKey === "hoursTravel" ? "Saving travel rules…" : "Save travel tiers"}
              disabled={savingKey === "hoursTravel"}
              onPress={() => {
                const under = Math.max(0, Math.min(500, Math.round(Number(travelUnderDraft) || 20)));
                const over = Math.max(0, Math.min(500, Math.round(Number(travelOverDraft) || 35)));
                const curRules = parseRules(admin.settings[SETTING.rules]);
                const next: AppDecisions = {
                  ...decisions,
                  hoursTravel: { hoursConfirmed: true, travelUnder: under, travelOver: over, decidedAt: nowIso() },
                };
                void persist(
                  "hoursTravel",
                  next,
                  { [SETTING.rules]: JSON.stringify({ ...curRules, travelUnder: under, travelOver: over }) },
                  `Travel fees saved ($${under} / $${over})`,
                );
              }}
            />
          </View>
          <View className="min-w-[180px] flex-1">
            <PillButton quiet label="Edit Studio vs. Home days" onPress={() => router.push("/admin/settings")} />
          </View>
        </View>
      </DecisionCard>

      {/* 8. Public Contact & Social Visibility */}
      <DecisionCard
        num={8}
        title="Public Contact & Social Visibility"
        subtitle="Choose which handles and phone number show publicly on the website and footer."
        decided={status.contactVisibility}
        saving={savingKey === "contactVisibility"}
      >
        <ToggleRow
          label="Show @locd.inwithfaith"
          hint="Business Instagram handle in footer & contact links."
          value={decisions.contactVisibility.showBusinessInstagram}
          onValueChange={(showBusinessInstagram) => {
            const next: AppDecisions = {
              ...decisions,
              contactVisibility: { ...decisions.contactVisibility, showBusinessInstagram, decidedAt: nowIso() },
            };
            const curVis = visibilityFrom(admin.settings);
            void persist("contactVisibility", next, {
              [SETTING.visibility]: JSON.stringify({ ...curVis, showBusinessInstagram }),
            }, "Business Instagram visibility updated");
          }}
        />
        <ToggleRow
          label="Show @faith.cordero22"
          hint="Personal Instagram handle linked beside the studio profile."
          value={decisions.contactVisibility.showPersonalInstagram}
          onValueChange={(showPersonalInstagram) => {
            const next: AppDecisions = {
              ...decisions,
              contactVisibility: { ...decisions.contactVisibility, showPersonalInstagram, decidedAt: nowIso() },
            };
            const curVis = visibilityFrom(admin.settings);
            void persist("contactVisibility", next, {
              [SETTING.visibility]: JSON.stringify({ ...curVis, showPersonalInstagram }),
            }, "Personal Instagram visibility updated");
          }}
        />
        <ToggleRow
          label="Show (480) 806-7675"
          hint="Direct call / text phone number visible on public pages."
          value={decisions.contactVisibility.showPhone}
          onValueChange={(showPhone) => {
            const next: AppDecisions = {
              ...decisions,
              contactVisibility: { ...decisions.contactVisibility, showPhone, decidedAt: nowIso() },
            };
            const curVis = visibilityFrom(admin.settings);
            void persist("contactVisibility", next, {
              [SETTING.visibility]: JSON.stringify({ ...curVis, showPhone }),
            }, "Phone visibility updated");
          }}
        />
      </DecisionCard>
    </ScrollView>
  );
}
