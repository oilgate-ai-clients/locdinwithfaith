import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Field, Group, LoadFailed, Loading, Panel, Problem, Tag } from "@/components/admin";
import { PillButton } from "@/components/brand";
import { SymbolIcon } from "@/components/symbol-icon";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { polishClientMessage } from "@/lib/api";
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

/** Warm bubbly local fallback when the FREE `polish-client-message` Edge Function isn't deployed yet. */
const WARM_VARIANTS: Record<string, string[]> = {
  bookingConfirmed: [
    "Hey {{client_name}}! You're officially booked for {{service_name}} on {{date}} at {{time}}! Your {{deposit}} deposit goes right toward your total — can't wait to see you at {{address}}!",
    "So excited to have you in my chair, {{client_name}}! {{service_name}} is locked in for {{date}} at {{time}} ({{deposit}} deposit applied). See you at {{address}}!",
  ],
  paidInFull: [
    "Thank you so much, {{client_name}}! Your {{service_name}} on {{date}} at {{time}} is paid in full ({{total}}). Just pull up to {{address}} and relax!",
    "All set, {{client_name}}! We received your full payment ({{total}}) for {{service_name}} on {{date}} at {{time}}. Can't wait to get your locs glowing at {{address}}!",
  ],
  depositReminder: [
    "Hey {{client_name}}! Just a sweet reminder to finish your {{deposit}} deposit so your {{service_name}} on {{date}} at {{time}} stays locked in. Text me anytime!",
    "Hi {{client_name}}! Your spot for {{service_name}} ({{date}} at {{time}}) is waiting — tap in your {{deposit}} deposit whenever you're ready. Reach out anytime!",
  ],
  tipAndReview: [
    "Hey {{client_name}}! Loved having you in my chair today — your locs looked gorgeous! If you had a great visit, a quick review ({{review_link}}) or tip ({{tip_link}}) means the world!",
    "Thank you for coming through, {{client_name}}! Hope you're loving your fresh locs. Leave a quick review ({{review_link}}) or tip ({{tip_link}}) anytime — see you next visit!",
  ],
  reschedule: [
    "Hey {{client_name}}! Need to shift your {{service_name}}? No stress at all — let's lock in a fresh time around {{date}} at {{time}}! Reply here anytime.",
    "Hi {{client_name}}! Checking in on your {{service_name}} — happy to get you moved to the best spot around {{date}} at {{time}}. Just text back!",
  ],
};

function localWarmPolish(text: string, templateKey: string): string {
  const options = WARM_VARIANTS[templateKey];
  if (options?.length) {
    const next = options.find((opt) => opt.trim() !== text.trim()) ?? options[0];
    const tokens = text.match(/\{\{[a-z0-9_]+\}\}/gi) ?? [];
    const missing = [...new Set(tokens)].filter((tok) => !next.includes(tok));
    return missing.length ? `${next} ${missing.join(" ")}` : next;
  }
  const cleaned = text.trim().replace(/\s+/g, " ");
  return cleaned ? `Hey! ${cleaned}` : cleaned;
}

export default function CommunicationsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const toast = useToast();
  const colors = useThemeColors();
  const wide = useWideStyle(960);

  const [templates, setTemplates] = useState<Record<TemplateKey, string>>(
    Object.fromEntries(DEFAULT_TEMPLATES.map((t) => [t.key, t.initial])) as Record<TemplateKey, string>,
  );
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
  }, [admin.loading, admin.failed, admin.settings]);

  async function refreshTemplate(t: (typeof DEFAULT_TEMPLATES)[number]) {
    setPolishingKey(t.key);
    setProblem(undefined);
    try {
      const res = await polishClientMessage({
        templateKey: t.key,
        channel: t.channel,
        message: templates[t.key],
        toneHint: "bubbly, warm, fun, polished customer-service voice",
      });
      setTemplates((prev) => ({ ...prev, [t.key]: res.polished }));
      setPolishSource((prev) => ({ ...prev, [t.key]: `Polished via free AI (${res.model || "free route"})` }));
      toast.show({ message: `${t.label} refreshed with AI`, symbol: "sparkles" });
    } catch {
      const fallback = localWarmPolish(templates[t.key], t.key);
      setTemplates((prev) => ({ ...prev, [t.key]: fallback }));
      setPolishSource((prev) => ({ ...prev, [t.key]: "Local warm-polish preview (deploy Edge Function for live free AI)" }));
      toast.show({ message: "Applied warm local polish (AI function pending deploy)", symbol: "sparkles" });
    } finally {
      setPolishingKey(undefined);
    }
  }

  async function saveAll() {
    setSaving(true);
    setProblem(undefined);
    try {
      await admin.saveSetting({ [SETTING.templates]: JSON.stringify(templates) });
      toast.show({ message: "Message templates saved", symbol: "checkmark.circle" });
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
            Customize Faith&apos;s client messages in a warm, bubbly voice. Tap Refresh to polish any template while keeping all placeholders intact.
          </Text>
          <View className="flex-row flex-wrap gap-[6px]">
            {PLACEHOLDERS.map((tok) => (
              <View key={tok} className="rounded-full border-hairline border-primary/25 bg-card px-item py-[4px]">
                <Text className="font-body-medium text-[12px] text-primary">{tok}</Text>
              </View>
            ))}
          </View>
        </Group>

        {DEFAULT_TEMPLATES.map((t) => {
          const isPolishing = polishingKey === t.key;
          return (
            <Panel key={t.key} className="gap-item py-item">
              <View className="flex-row flex-wrap items-center justify-between gap-stack">
                <View className="flex-1 gap-inline">
                  <Text className="font-body-semibold text-[16px] text-card-foreground">{t.label}</Text>
                  <Tag label={t.channel === "sms" ? "SMS" : "Email"} />
                </View>
                <View className="flex-row gap-stack">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Refresh ${t.label} with AI polish`}
                    disabled={isPolishing}
                    onPress={() => refreshTemplate(t)}
                    className="min-h-[38px] flex-row items-center gap-[6px] rounded-full bg-primary/15 px-item active:opacity-70"
                  >
                    <SymbolIcon {...symbolProps("sparkles")} size={15} tintColor={colors.primary} />
                    <Text className="font-body-semibold text-[13px] text-primary">{isPolishing ? "Polishing…" : "Refresh"}</Text>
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
          <PillButton label={saving ? "Saving…" : "Save all templates"} disabled={saving} onPress={saveAll} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
