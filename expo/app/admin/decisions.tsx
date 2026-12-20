import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Group, LoadFailed, Loading, Panel, Problem, Tag } from "@/components/admin";
import { LOGO_CHOICES, LogoMark, PillButton } from "@/components/brand";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { readDecisionAnswers, saveDecisionAnswer } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useWideStyle } from "@/lib/layout";
import { SETTING, useStudio } from "@/lib/studio-context";
import { useLoad } from "@/lib/use-load";
import { cn } from "@/lib/utils";

/** Studio Admin Decisions — Faith & LaVante only (linked from Account dropdown). */
export default function DecisionsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const studio = useStudio();
  const auth = useAuth();
  const toast = useToast();
  const wide = useWideStyle(960);

  const answers = useLoad(readDecisionAnswers, []);
  const [selectedLogo, setSelectedLogo] = useState(studio.activeLogo || "faith-studio-signature");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const touchedRef = useRef(false);

  useEffect(() => {
    if (touchedRef.current) return;
    const fromSettings = (admin.settings[SETTING.activeLogo] ?? "").trim();
    const fromDecision = typeof answers.data?.active_logo === "string" ? answers.data.active_logo.trim() : "";
    const resolved = fromSettings || fromDecision || "faith-studio-signature";
    if (LOGO_CHOICES.some((c) => c.id === resolved)) {
      setSelectedLogo(resolved);
    }
  }, [admin.settings, answers.data]);

  async function saveLogoDecision() {
    setSaving(true);
    setProblem(undefined);
    try {
      await admin.saveSetting({ [SETTING.activeLogo]: selectedLogo });
      await saveDecisionAnswer("active_logo", selectedLogo, auth.email);
      toast.show({ message: "Brand logo decision saved sitewide", symbol: "checkmark.circle" });
    } catch {
      setProblem("The logo decision could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  if (admin.loading) return <View style={wide} className="p-margin"><Loading rows={4} /></View>;
  if (admin.failed) return <View style={wide} className="p-margin"><LoadFailed what="Studio decisions" onRetry={admin.reload} /></View>;

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 24 }]}>
      <Group title="Decisions">
        <Text className="text-[14px] leading-[20px] text-muted-foreground">
          Admin-only brand decisions for Faith &amp; LaVante. Saving the Logo Decision updates the site header logo live across every screen.
        </Text>
      </Group>

      <Group title="Logo Decision">
        <View className="gap-item">
          {LOGO_CHOICES.map((choice) => {
            const active = selectedLogo === choice.id;
            return (
              <Pressable
                key={choice.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                aria-checked={active}
                onPress={() => {
                  touchedRef.current = true;
                  setSelectedLogo(choice.id);
                }}
                className={cn(
                  "gap-stack rounded-card border-[1.5px] bg-card p-inset active:opacity-80",
                  active ? "border-primary" : "border-foreground/15",
                )}
              >
                <View className="flex-row items-center justify-between gap-item">
                  <View className="flex-1 gap-inline">
                    <Text className="font-body-semibold text-[16px] text-card-foreground">{choice.name}</Text>
                    <Text className="text-[12px] text-muted-foreground">{choice.group}</Text>
                  </View>
                  {active ? <Tag strong label="Selected" /> : null}
                </View>
                <View className="flex-row flex-wrap gap-item pt-inline">
                  <View className="flex-1 min-w-[140px] items-center justify-center rounded-control bg-[#FDF6F9] px-item py-stack">
                    <LogoMark logoId={choice.id} height={36} onNight={false} />
                  </View>
                  <View className="flex-1 min-w-[140px] items-center justify-center rounded-control bg-[#0E0A0D] px-item py-stack">
                    <LogoMark logoId={choice.id} height={36} onNight={true} />
                  </View>
                </View>
                <Text className="text-[13px] leading-[18px] text-muted-foreground">{choice.note}</Text>
              </Pressable>
            );
          })}
        </View>
        <Problem>{problem}</Problem>
        <PillButton
          label={saving ? "Saving logo…" : "Save active logo sitewide"}
          disabled={saving}
          onPress={saveLogoDecision}
        />
      </Group>

      <Group title="Studio standards">
        <Panel className="gap-stack py-item">
          <Text className="font-body-semibold text-[15px] text-card-foreground">Active brand decisions</Text>
          <Text className="text-[13px] leading-[19px] text-muted-foreground">
            • Mobile Visit stays a visit-mode add-on (never a standalone service card).{"\n"}
            • All 3 (Best Value) stays pinned last in Services.{"\n"}
            • AI message polish runs strictly on the FREE LiteLLM route.{"\n"}
            • Tip &amp; review prompts follow every appointment (deposit or paid in full).
          </Text>
        </Panel>
      </Group>
    </ScrollView>
  );
}
