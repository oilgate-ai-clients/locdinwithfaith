import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, Field, LoadFailed, Loading, Problem } from "@/components/admin";
import { LOGO_CHOICES, LogoMark, PillButton } from "@/components/brand";
import { CardLogoChooser } from "@/components/card-chooser";
import { SymbolIcon } from "@/components/symbol-icon";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { readDecisionAnswers, saveDecisionAnswer } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  type AppDecisions,
  countDecisions,
  DEFAULT_DECISIONS,
  HANDOFF_TASKS,
  type HandoffTaskKey,
  parseDecisions,
} from "@/lib/decisions";
import { useWideStyle } from "@/lib/layout";
import { SETTING, useStudio } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { night, useThemeColors } from "@/lib/theme";
import { useLoad } from "@/lib/use-load";
import { cn } from "@/lib/utils";

const NO_OUTLINE = Platform.OS === "web" ? ({ outlineStyle: "none", outlineWidth: 0 } as object) : undefined;
const LOGO_GROUPS = ["All", "Signature & Flyer", "Editorial & Luxury", "Marks & Emblems", "Modern & Minimal"] as const;
type LogoFilter = (typeof LOGO_GROUPS)[number];

export default function DecisionsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const auth = useAuth();
  const studio = useStudio();
  const toast = useToast();
  const colors = useThemeColors();
  const wide = useWideStyle(980);

  const dbAnswers = useLoad(() => readDecisionAnswers(), []);
  const [decisions, setDecisions] = useState<AppDecisions>(DEFAULT_DECISIONS);
  const [logoFilter, setLogoFilter] = useState<LogoFilter>("All");
  const [savingKey, setSavingKey] = useState<string | undefined>();
  const [noteDrafts, setNoteDrafts] = useState<Partial<Record<HandoffTaskKey, string>>>({});
  const [problem, setProblem] = useState<string | undefined>();
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (admin.loading || admin.failed || hydratedRef.current) return;
    hydratedRef.current = true;
    const explicitLogo = (admin.settings[SETTING.brandLogoKey] ?? "").trim() || (admin.settings[SETTING.activeLogo] ?? "").trim();
    const parsed = parseDecisions(admin.settings[SETTING.decisions], explicitLogo || undefined);
    setDecisions(parsed);
    const notes: Partial<Record<HandoffTaskKey, string>> = {};
    for (const t of HANDOFF_TASKS) notes[t.key] = parsed.handoff[t.key]?.note ?? "";
    setNoteDrafts(notes);
  }, [admin.loading, admin.failed, admin.settings]);

  async function persist(key: string, next: AppDecisions, extraSettings: Record<string, string>, doneMessage: string) {
    setSavingKey(key);
    setProblem(undefined);
    setDecisions(next);
    try {
      await admin.saveSetting({ [SETTING.decisions]: JSON.stringify(next), ...extraSettings });
      await saveDecisionAnswer(
        key,
        (key === "logo" ? next.logo : next.handoff[key as HandoffTaskKey]) as unknown as Record<string, string | boolean>,
        auth.email || "admin",
      ).catch(() => undefined);
      studio.reload();
      toast.show({ message: doneMessage, symbol: "checkmark.circle" });
    } catch {
      setProblem("That change could not be saved. Check your connection and try again.");
    } finally {
      setSavingKey(undefined);
    }
  }

  const nowIso = () => new Date().toISOString();
  if (admin.loading) return <View style={wide} className="p-margin"><Loading rows={6} /></View>;
  if (admin.failed) return <View style={wide} className="p-margin"><LoadFailed what="Launch decisions" onRetry={admin.reload} /></View>;

  const { decided, pending, total, status } = countDecisions(decisions);
  const progressPct = Math.round((decided / total) * 100);
  const visibleLogos = logoFilter === "All" ? LOGO_CHOICES : LOGO_CHOICES.filter((l) => l.group === logoFilter);
  const activeLogoMeta = LOGO_CHOICES.find((l) => l.id === decisions.logo.brandLogoKey) ?? LOGO_CHOICES[0];

  return (
    <ScrollView
      className="flex-1 bg-background"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 14, paddingBottom: insets.bottom + 40, gap: 20 }]}
    >
      <View className="gap-item rounded-card border-hairline border-primary/25 bg-card p-inset">
        <View className="flex-row flex-wrap items-start justify-between gap-item">
          <View className="flex-1 gap-[4px]">
            <Text className="font-body-semibold text-[11px] uppercase tracking-[1.2px] text-primary">Account Dropdown · Launch &amp; Handoff</Text>
            <Text accessibilityRole="header" className="font-display text-[32px] leading-[36px] text-card-foreground">Launch Decisions</Text>
            <Text className="text-[14px] leading-[20px] text-muted-foreground">
              One-time launch decisions and transition tasks to lock and hand off the app to Faith. Ongoing studio settings live in their own tabs.
            </Text>
          </View>
          <View className="items-end gap-[4px]">
            <View className="rounded-full px-[12px] py-[5px]" style={{ backgroundColor: pending === 0 ? "#1F6E43" : colors.primary }}>
              <Text className="font-body-bold text-[12px]" style={{ color: pending === 0 ? "#FFFFFF" : colors.primaryForeground }}>{pending === 0 ? "Ready for Go-Live" : `${pending} left`}</Text>
            </View>
            <Text className="font-body-medium text-[12px] text-muted-foreground">{decided} of {total} done ({progressPct}%)</Text>
          </View>
        </View>
        <View className="h-[7px] w-full overflow-hidden rounded-full" style={{ backgroundColor: `${colors.foreground}12` }}>
          <View className="h-full rounded-full" style={{ width: `${progressPct}%`, backgroundColor: pending === 0 ? "#1F6E43" : colors.primary }} />
        </View>
        <View className="flex-row flex-wrap gap-stack pt-[2px]">
          <Pressable onPress={() => router.replace("/admin/settings")} style={NO_OUTLINE} className="rounded-full border-hairline border-foreground/20 bg-background px-item py-[7px] active:opacity-70">
            <Text className="font-body-medium text-[12px] text-foreground">Ongoing Settings →</Text>
          </Pressable>
          <Pressable onPress={() => router.replace("/admin/communications")} style={NO_OUTLINE} className="rounded-full border-hairline border-foreground/20 bg-background px-item py-[7px] active:opacity-70">
            <Text className="font-body-medium text-[12px] text-foreground">AI Voice &amp; Templates →</Text>
          </Pressable>
          <Pressable onPress={() => router.replace("/admin/services")} style={NO_OUTLINE} className="rounded-full border-hairline border-foreground/20 bg-background px-item py-[7px] active:opacity-70">
            <Text className="font-body-medium text-[12px] text-foreground">Prices &amp; Deposits →</Text>
          </Pressable>
        </View>
        
        <Problem>{problem}</Problem>
      </View>
      <View className="gap-item rounded-card border-hairline border-foreground/15 bg-card p-inset">
        <View className="flex-row items-start justify-between gap-item">
          <View className="flex-1 gap-[2px]">
            <Text className="font-body-semibold text-[11px] uppercase tracking-[1px] text-muted-foreground">One-Time Decision 1</Text>
            <Text accessibilityRole="header" className="font-display text-[24px] leading-[28px] text-card-foreground">Final Brand Logo Pick</Text>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">Pick Faith&apos;s final logo from all {LOGO_CHOICES.length} unique concepts. Updates the centered header across the app.</Text>
          </View>
          <View className="rounded-full px-[10px] py-[4px]" style={{ backgroundColor: status.logo ? colors.primary : `${colors.foreground}12` }}>
            <Text className="font-body-bold text-[11px]" style={{ color: status.logo ? colors.primaryForeground : colors.mutedForeground }}>
              {savingKey === "logo" ? "Saving…" : status.logo ? "Locked" : "Pending"}
            </Text>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-item">
          <View className="min-w-[220px] flex-1 items-center justify-center rounded-card border-hairline border-foreground/15 px-item py-item" style={{ backgroundColor: "#FBF8F4" }}>
            <Text className="mb-[6px] font-body-semibold text-[10px] uppercase tracking-[1px]" style={{ color: "#6F645E" }}>Light header preview</Text>
            <LogoMark logoId={activeLogoMeta.id} height={44} onNight={false} />
          </View>
          <View className="min-w-[220px] flex-1 items-center justify-center rounded-card border-hairline border-foreground/15 px-item py-item" style={{ backgroundColor: night.solid }}>
            <Text className="mb-[6px] font-body-semibold text-[10px] uppercase tracking-[1px]" style={{ color: "#C8B8C0" }}>Dark header preview</Text>
            <LogoMark logoId={activeLogoMeta.id} height={44} onNight={true} />
          </View>
        </View>
        <Chips label="Filter logos" options={LOGO_GROUPS.map((g) => ({ label: g, value: g }))} value={logoFilter} onChange={(v) => setLogoFilter(v as LogoFilter)} />
        <View className="flex-row flex-wrap gap-stack">
          {visibleLogos.map((logo) => {
            const selected = decisions.logo.brandLogoKey === logo.id;
            return (
              <Pressable
                key={logo.id}
                accessibilityRole="radio"
                aria-checked={selected}
                onPress={() => setDecisions((prev) => ({ ...prev, logo: { ...prev.logo, brandLogoKey: logo.id } }))}
                style={[NO_OUTLINE, { width: Platform.OS === "web" ? ("calc(50% - 4px)" as unknown as number) : "48%", minWidth: 140, flexGrow: 1, borderWidth: selected ? 2 : 1, borderColor: selected ? colors.primary : `${colors.foreground}1A`, backgroundColor: selected ? `${colors.primary}0D` : colors.background }]}
                className="items-center justify-center gap-[6px] rounded-card p-item active:opacity-80"
              >
                <LogoMark logoId={logo.id} height={36} />
                <Text numberOfLines={1} className={cn("text-center text-[12px]", selected ? "font-body-bold text-primary" : "font-body-medium text-foreground")}>{logo.name}</Text>
              </Pressable>
            );
          })}
        </View>
        <PillButton
          label={savingKey === "logo" ? "Saving logo…" : `Save & lock "${activeLogoMeta.name}"`}
          disabled={savingKey === "logo"}
          onPress={() => {
            const next: AppDecisions = { ...decisions, logo: { brandLogoKey: activeLogoMeta.id, decidedAt: nowIso() } };
            void persist("logo", next, { [SETTING.brandLogoKey]: activeLogoMeta.id, [SETTING.activeLogo]: activeLogoMeta.id }, `Logo locked: ${activeLogoMeta.name}`);
          }}
        />
      </View>

      {/* Options only: every card and logo stays undecided; shortlist is device-local and never saved to the studio. */}
      <CardLogoChooser activeLogoKey={decisions.logo.brandLogoKey} />

      <View className="gap-item rounded-card border-hairline border-foreground/15 bg-card p-inset">
        <View className="gap-[2px]">
          <Text className="font-body-semibold text-[11px] uppercase tracking-[1px] text-muted-foreground">One-Time Handoff Checklist</Text>
          <Text accessibilityRole="header" className="font-display text-[24px] leading-[28px] text-card-foreground">Transition &amp; Go-Live Tasks</Text>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Check off each transition task as you finish it with Faith. Changes save to the studio database.</Text>
        </View>
        <View className="gap-item">
          {HANDOFF_TASKS.map((task) => {
            const state = decisions.handoff[task.key];
            const isSaving = savingKey === task.key;
            return (
              <View key={task.key} className="gap-stack rounded-card border-hairline p-item" style={{ borderColor: state.done ? `${colors.primary}66` : `${colors.foreground}1A`, backgroundColor: state.done ? `${colors.primary}08` : colors.background }}>
                <View className="flex-row items-center justify-between gap-item">
                  <View className="flex-1 gap-[2px]">
                    <View className="flex-row items-center gap-[6px]">
                      <SymbolIcon {...symbolProps(state.done ? "checkmark.circle.fill" : "circle")} size={17} tintColor={state.done ? colors.primary : colors.mutedForeground} />
                      <Text className="flex-1 font-body-semibold text-[15px] text-card-foreground">{task.title}</Text>
                    </View>
                    <Text className="pl-[23px] text-[13px] leading-[18px] text-muted-foreground">{task.description}</Text>
                  </View>
                  <Switch
                    accessibilityLabel={`Mark "${task.title}" done`}
                    value={state.done}
                    disabled={isSaving}
                    onValueChange={(done) => {
                      const next: AppDecisions = {
                        ...decisions,
                        handoff: { ...decisions.handoff, [task.key]: { done, note: (noteDrafts[task.key] ?? state.note ?? "").trim(), decidedAt: done ? nowIso() : undefined } },
                      };
                      void persist(task.key, next, {}, done ? `Completed: ${task.title}` : `Reopened: ${task.title}`);
                    }}
                    trackColor={{ true: colors.primary }}
                  />
                </View>
                <View className="flex-row flex-wrap items-center justify-between gap-stack pl-[23px]">
                  <Pressable onPress={() => router.replace(task.route)} style={NO_OUTLINE} className="rounded-full border-hairline border-primary/35 px-item py-[5px] active:opacity-70">
                    <Text className="font-body-semibold text-[12px] text-primary">{task.actionLabel} →</Text>
                  </Pressable>
                  {state.decidedAt ? <Text className="text-[11px] text-muted-foreground">Checked {new Date(state.decidedAt).toLocaleDateString()}</Text> : null}
                </View>
                <View className="flex-row items-end gap-stack pl-[23px]">
                  <View className="flex-1">
                    <Field label="Optional handoff note" value={noteDrafts[task.key] ?? ""} onChangeText={(v) => setNoteDrafts((prev) => ({ ...prev, [task.key]: v }))} placeholder="Add a quick note or link pointer…" />
                  </View>
                  <Pressable
                    disabled={isSaving}
                    onPress={() => {
                      const next: AppDecisions = { ...decisions, handoff: { ...decisions.handoff, [task.key]: { ...state, note: (noteDrafts[task.key] ?? "").trim() } } };
                      void persist(task.key, next, {}, `Saved note for ${task.title}`);
                    }}
                    style={NO_OUTLINE}
                    className="mb-[2px] min-h-[40px] items-center justify-center rounded-full bg-primary/12 px-item active:opacity-70"
                  >
                    <Text className="font-body-semibold text-[12px] text-primary">Save note</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </ScrollView>
  );
}
