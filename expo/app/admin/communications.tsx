import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, Field, Group, LoadFailed, Loading, Panel, Problem, Tag } from "@/components/admin";
import { PillButton } from "@/components/brand";
import { SymbolIcon } from "@/components/symbol-icon";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { type CommEmojiLevel, type CommVoicePreset, polishClientMessage } from "@/lib/api";
import { useWideStyle } from "@/lib/layout";
import { parseJson } from "@/lib/studio";
import { SETTING } from "@/lib/studio-context";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";

const DEFAULT_TEMPLATES = [
  {
    key: "bookingConfirmed",
    label: "Booking Confirmed",
    channel: "email" as const,
    initial:
      "Hey {{client_name}}! You're officially locked in for {{service_name}} on {{date}} at {{time}}! Your {{deposit}} deposit goes right toward your total. Can't wait to have you in my chair at {{address}} — see you soon!",
  },
  {
    key: "paidInFull",
    label: "Paid in Full",
    channel: "email" as const,
    initial:
      "Thank you so much, {{client_name}}! Your {{service_name}} on {{date}} at {{time}} is paid in full ({{total}}). All you have to do is pull up and relax — I'll take great care of your locs at {{address}}!",
  },
  {
    key: "depositReminder",
    label: "Deposit Reminder",
    channel: "sms" as const,
    initial:
      "Hey {{client_name}}! Just a quick friendly reminder to finish your {{deposit}} deposit to lock in your {{service_name}} on {{date}} at {{time}}. Text me anytime if you need help!",
  },
  {
    key: "tipAndReview",
    label: "After-Appointment Tip & Review",
    channel: "email" as const,
    initial:
      "Hey {{client_name}}! Thank you so much for sitting in my chair today — your locs looked AMAZING! If you loved your visit, I'd be so grateful for a quick review ({{review_link}}) or tip ({{tip_link}}). Can't wait to see you next time!",
  },
  {
    key: "reschedule",
    label: "Reschedule",
    channel: "sms" as const,
    initial:
      "Hey {{client_name}}! Just checking in about your {{service_name}} — we'd love to get you moved to a fresh spot that works best! Reply here or pick a new time for {{date}} at {{time}}.",
  },
] as const;

type TemplateKey = (typeof DEFAULT_TEMPLATES)[number]["key"];

const PLACEHOLDERS = [
  "{{client_name}}",
  "{{service_name}}",
  "{{date}}",
  "{{time}}",
  "{{deposit}}",
  "{{total}}",
  "{{address}}",
  "{{tip_link}}",
  "{{review_link}}",
];

const VOICE_OPTIONS: { label: string; value: CommVoicePreset }[] = [
  { label: "Bubbly & Warm", value: "bubbly_warm" },
  { label: "Luxury Chic", value: "luxury_chic" },
  { label: "Friendly & Direct", value: "friendly_direct" },
  { label: "Custom", value: "custom" },
];

const EMOJI_OPTIONS: { label: string; value: CommEmojiLevel }[] = [
  { label: "None", value: "none" },
  { label: "Light", value: "light" },
  { label: "Fun", value: "fun" },
];

interface VoiceConfig {
  voicePreset: CommVoicePreset;
  voiceInstructions: string;
  emojiLevel: CommEmojiLevel;
  includeTipReview: boolean;
  includeReschedule: boolean;
  signOff: string;
}

const DEFAULT_VOICE: VoiceConfig = {
  voicePreset: "bubbly_warm",
  voiceInstructions: "Warm, encouraging, excited to see clients in the chair.",
  emojiLevel: "light",
  includeTipReview: false,
  includeReschedule: true,
  signOff: "Faith",
};
export default function CommunicationsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const toast = useToast();
  const colors = useThemeColors();
  const wide = useWideStyle(960);

  const [templates, setTemplates] = useState<Record<TemplateKey, string>>(
    Object.fromEntries(DEFAULT_TEMPLATES.map((t) => [t.key, t.initial])) as Record<TemplateKey, string>,
  );
  const [voice, setVoice] = useState<VoiceConfig>(DEFAULT_VOICE);
  const [polishingKey, setPolishingKey] = useState<TemplateKey | undefined>();
  const [polishSource, setPolishSource] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (admin.loading || admin.failed || hydratedRef.current) return;
    hydratedRef.current = true;
    const saved = parseJson<Partial<Record<TemplateKey, string>>>(admin.settings[SETTING.templates], {});
    setTemplates(
      Object.fromEntries(DEFAULT_TEMPLATES.map((t) => [t.key, saved[t.key] || t.initial])) as Record<TemplateKey, string>,
    );
    const savedVoice = parseJson<Partial<VoiceConfig>>(admin.settings[SETTING.commVoice], {});
    setVoice({
      voicePreset: savedVoice.voicePreset ?? DEFAULT_VOICE.voicePreset,
      voiceInstructions: typeof savedVoice.voiceInstructions === "string" ? savedVoice.voiceInstructions : DEFAULT_VOICE.voiceInstructions,
      emojiLevel: savedVoice.emojiLevel ?? DEFAULT_VOICE.emojiLevel,
      includeTipReview: savedVoice.includeTipReview === true,
      includeReschedule: savedVoice.includeReschedule !== false,
      signOff: typeof savedVoice.signOff === "string" ? savedVoice.signOff : DEFAULT_VOICE.signOff,
    });
  }, [admin.loading, admin.failed, admin.settings]);

  async function refreshTemplate(t: (typeof DEFAULT_TEMPLATES)[number]) {
    setPolishingKey(t.key);
    setProblem(undefined);
    try {
      const res = await polishClientMessage({
        templateKey: t.key,
        channel: t.channel,
        message: templates[t.key],
        voicePreset: voice.voicePreset,
        voiceInstructions: voice.voiceInstructions,
        emojiLevel: voice.emojiLevel,
        includeTipReview: voice.includeTipReview || t.key === "tipAndReview",
        includeReschedule: voice.includeReschedule || t.key === "reschedule",
        signOff: voice.signOff,
      });
      setTemplates((prev) => ({ ...prev, [t.key]: res.polished }));
      setPolishSource((prev) => ({
        ...prev,
        [t.key]: `Live AI rewrite via ${res.model || "Workers AI"} · ${new Date().toLocaleTimeString()}`,
      }));
      toast.show({ message: `${t.label} rewritten with live AI`, symbol: "sparkles" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Live AI rewrite failed. Check your connection and try again.";
      setPolishSource((prev) => ({ ...prev, [t.key]: `Error: ${msg}` }));
      setProblem(msg);
    } finally {
      setPolishingKey(undefined);
    }
  }

  async function saveAll() {
    setSaving(true);
    setProblem(undefined);
    try {
      await admin.saveSetting({
        [SETTING.templates]: JSON.stringify(templates),
        [SETTING.commVoice]: JSON.stringify(voice),
      });
      toast.show({ message: "Templates & AI voice saved", symbol: "checkmark.circle" });
    } catch {
      setProblem("Templates could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  if (admin.loading) return <View style={wide} className="p-margin"><Loading rows={5} /></View>;
  if (admin.failed) return <View style={wide} className="p-margin"><LoadFailed what="Message templates" onRetry={admin.reload} /></View>;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }]}>
        <Group title="Communications">
          <Text className="text-[14px] leading-[20px] text-muted-foreground">
            Tune Faith&apos;s live AI voice below. Every tap on &quot;Refresh with AI&quot; sends your draft and settings to our live AI endpoint for a fresh, unique rewrite while keeping all placeholders intact.
          </Text>
          <View className="flex-row flex-wrap gap-[6px]">
            {PLACEHOLDERS.map((tok) => (
              <View key={tok} className="rounded-full border-hairline border-primary/25 bg-card px-item py-[4px]">
                <Text className="font-body-medium text-[12px] text-primary">{tok}</Text>
              </View>
            ))}
          </View>
        </Group>

        <Panel className="gap-item py-item">
          <Text className="font-body-semibold text-[16px] text-card-foreground">Live AI Voice &amp; Presets</Text>
          <View className="gap-stack">
            <Text className="text-[12px] font-body-medium text-muted-foreground">Voice style</Text>
            <Chips label="Voice style" options={VOICE_OPTIONS} value={voice.voicePreset} onChange={(v) => setVoice((prev) => ({ ...prev, voicePreset: v as CommVoicePreset }))} />
          </View>
          <Field
            label="Voice instructions"
            value={voice.voiceInstructions}
            onChangeText={(v) => setVoice((prev) => ({ ...prev, voiceInstructions: v }))}
            multiline
            className="min-h-[68px]"
            textAlignVertical="top"
            placeholder="Describe how Faith sounds to her clients..."
            maxLength={400}
          />
          <View className="gap-stack">
            <Text className="text-[12px] font-body-medium text-muted-foreground">Emoji level</Text>
            <Chips label="Emoji level" options={EMOJI_OPTIONS} value={voice.emojiLevel} onChange={(v) => setVoice((prev) => ({ ...prev, emojiLevel: v as CommEmojiLevel }))} />
          </View>
          <View className="flex-row items-center justify-between gap-item py-[4px]">
            <View className="flex-1">
              <Text className="font-body-medium text-[14px] text-card-foreground">Include Tip &amp; Review link</Text>
              <Text className="text-[12px] text-muted-foreground">Weaves in &#123;&#123;review_link&#125;&#125; and &#123;&#123;tip_link&#125;&#125;</Text>
            </View>
            <Switch value={voice.includeTipReview} onValueChange={(v) => setVoice((prev) => ({ ...prev, includeTipReview: v }))} trackColor={{ true: colors.primary }} />
          </View>
          <View className="flex-row items-center justify-between gap-item py-[4px]">
            <View className="flex-1">
              <Text className="font-body-medium text-[14px] text-card-foreground">Include Reschedule line</Text>
              <Text className="text-[12px] text-muted-foreground">Adds a warm option to reply or reschedule</Text>
            </View>
            <Switch value={voice.includeReschedule} onValueChange={(v) => setVoice((prev) => ({ ...prev, includeReschedule: v }))} trackColor={{ true: colors.primary }} />
          </View>
          <Field
            label="Custom sign-off name"
            value={voice.signOff}
            onChangeText={(v) => setVoice((prev) => ({ ...prev, signOff: v }))}
            placeholder="e.g. Faith, xoxo Faith, Loc'd In with Faith"
            maxLength={80}
          />
        </Panel>

        {DEFAULT_TEMPLATES.map((t) => {
          const isPolishing = polishingKey === t.key;
          return (
            <Panel key={t.key} className="gap-item py-item">
              <View className="flex-row flex-wrap items-center justify-between gap-stack">
                {/* A minimum width lets the actions wrap below the heading on narrow screens instead of squeezing it
                    into a one-word-per-line column. */}
                <View className="min-w-[200px] flex-1 gap-inline">
                  <Text accessibilityRole="header" className="font-body-semibold text-[16px] text-card-foreground">{t.label}</Text>
                  <Tag label={t.channel === "sms" ? "SMS" : "Email"} />
                </View>
                <View className="flex-row gap-stack">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Refresh ${t.label} with AI`}
                    disabled={isPolishing}
                    onPress={() => refreshTemplate(t)}
                    className="min-h-[38px] flex-row items-center gap-[6px] rounded-full bg-primary/15 px-item active:opacity-70"
                  >
                    <SymbolIcon {...symbolProps("sparkles")} size={15} tintColor={colors.primary} />
                    <Text className="font-body-semibold text-[13px] text-primary">{isPolishing ? "Polishing with AI…" : "Refresh with AI"}</Text>
                  </Pressable>
                  <Button
                    variant="ghost"
                    onPress={() => {
                      setTemplates((prev) => ({ ...prev, [t.key]: t.initial }));
                      setPolishSource((prev) => ({ ...prev, [t.key]: "" }));
                    }}
                  >
                    Reset
                  </Button>
                </View>
              </View>
              <Field
                label={`${t.label} wording`}
                value={templates[t.key]}
                onChangeText={(v) => setTemplates((prev) => ({ ...prev, [t.key]: v }))}
                multiline
                className={t.channel === "sms" ? "min-h-[84px]" : "min-h-[104px]"}
                textAlignVertical="top"
                maxLength={t.channel === "sms" ? 400 : 1400}
              />
              {polishSource[t.key] ? (
                <Text className="text-[12px] leading-[17px] text-muted-foreground">{polishSource[t.key]}</Text>
              ) : null}
            </Panel>
          );
        })}

        <View className="gap-item">
          <Problem>{problem}</Problem>
          <PillButton label={saving ? "Saving…" : "Save templates & AI voice"} disabled={saving} onPress={saveAll} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
