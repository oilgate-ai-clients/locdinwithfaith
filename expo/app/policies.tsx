import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PillButton, SectionTitle, VisitBlock } from "@/components/brand";
import { Text } from "@/components/ui/Text";
import { TopBar } from "@/components/top-bar";
import { readable } from "@/lib/layout";

const policies = [
  {
    title: "Deposits",
    lines: [
      "$20 deposit for Retwist + Style, All 3 and Treatments. $50 for Loc Reattachments and Full-Head Reattachment.",
      "Your deposit goes toward your total. A mobile visit uses the deposit of the service you book.",
      "A request stays pending until Faith confirms your appointment and deposit.",
    ],
  },
  {
    title: "Balance",
    lines: ["The remaining balance is due at your appointment. Faith takes Venmo, PayPal, Apple Pay and Zelle at (480) 806-7675."],
  },
  {
    title: "Changes and cancellations",
    lines: [
      "Cancel or reschedule at least 24 hours ahead and your deposit may qualify for a refund.",
      "Late cancellations and no-shows may forfeit the deposit.",
      "To change an appointment, text Faith at (480) 806-7675.",
    ],
  },
  {
    title: "Getting ready",
    lines: [
      "Reattachments need photos of your locs before the appointment: front, back and any problem spots.",
      "If your locs are not prepared for reattachment, Preparation adds $100 and two hours.",
      "Final reattachment pricing depends on loc count, size and condition.",
    ],
  },
  {
    title: "Mobile visits",
    lines: [
      "Faith travels across the Phoenix metro area. +$20 when the drive from Central Phoenix is under 30 minutes, +$35 at 30 minutes or more.",
      "The fee is added once and Faith verifies the travel.",
    ],
  },
];

const faqs = [
  { q: "Is my appointment confirmed when I send a request?", a: "Not yet. It stays pending until Faith confirms the time and your deposit." },
  { q: "Does the deposit come off my total?", a: "Yes. The deposit is credited and the rest is due at your appointment." },
  { q: "Which time zone are the times in?", a: "Phoenix time, always, even if you are traveling." },
  { q: "Why are Tuesdays so short?", a: "Tuesday is open 11 PM to 11:30 PM only, so it fits a short treatment and nothing longer." },
  { q: "Can I add a treatment to another service?", a: "Yes. Treatments are available on their own or added to any loc service. Tell Faith in your notes." },
];

export default function PoliciesScreen() {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-background">
    <TopBar back />
    <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="never" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 32 }]}>
      <Text accessibilityRole="header" className="font-display-italic text-[40px] leading-[48px] text-foreground">
        Policies & FAQ
      </Text>
      {policies.map((p) => (
        <View key={p.title} className="gap-stack">
          <SectionTitle>{p.title}</SectionTitle>
          {p.lines.map((line) => (
            <Text key={line} className="text-base leading-[23px] text-foreground">
              {line}
            </Text>
          ))}
        </View>
      ))}
      <View className="gap-item">
        <SectionTitle>Questions</SectionTitle>
        {faqs.map((f) => (
          <View key={f.q} className="gap-inline rounded-card bg-card p-inset">
            <Text className="font-body-semibold text-base text-card-foreground">{f.q}</Text>
            <Text className="text-[15px] leading-[21px] text-muted-foreground">{f.a}</Text>
          </View>
        ))}
      </View>
      <View className="gap-item">
        <SectionTitle>Studio</SectionTitle>
        <VisitBlock />
      </View>
      <PillButton label="Book with Faith" onPress={() => router.push("/book")} />
    </ScrollView>
    </View>
  );
}
