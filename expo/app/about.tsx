import { Image } from "expo-image";
import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { contact, Hairline, LinkRow, PillButton, SectionTitle, VisitBlock } from "@/components/brand";
import { Text } from "@/components/ui/Text";
import { TopBar } from "@/components/top-bar";
import { readable } from "@/lib/layout";
import { photos } from "@/lib/photos";

const specialties = ["Retwists and styles", "Loc reattachments, a few locs or a full head", "Hot oil, scalp massage and deep conditioning", "Studio visits and mobile visits across Phoenix"];

export default function AboutScreen() {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-background">
    <TopBar back />
    <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="never" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 32 }]}>
      <View className="gap-inset">
        <Image source={photos.portrait} style={{ width: "100%", aspectRatio: 420 / 560 }} className="rounded-hero" contentFit="cover" accessibilityLabel="Faith Cordero" />
        <Text accessibilityRole="header" className="font-display-italic text-[40px] leading-[46px] text-foreground">
          Hey, I'm Faith, your PHX Loctician
        </Text>
        <Text className="text-[17px] leading-[24px] text-foreground">
          Retwists, styles, treatments and loc reattachments from my studio in Central Phoenix, or I'll come to you.
        </Text>
        <PillButton label="Book with Faith" onPress={() => router.push("/book")} />
      </View>

      <View className="gap-item">
        <SectionTitle>What I do</SectionTitle>
        <View>
          {specialties.map((line, i) => (
            <View key={line}>
              {i ? <Hairline /> : null}
              <Text className="py-item text-base text-foreground">{line}</Text>
            </View>
          ))}
        </View>
      </View>

      <View className="gap-stack rounded-card bg-card p-inset">
        <Text className="font-display-light-italic text-[22px] leading-[28px] text-card-foreground">
          "I have called thee by thy name; thou art mine."
        </Text>
        <Text className="font-body-medium text-[13px] text-muted-foreground">Isaiah 43:1</Text>
      </View>

      <View className="gap-item">
        <SectionTitle>Studio</SectionTitle>
        <VisitBlock />
        <Hairline />
        <LinkRow icon="phone" label="Call or text Faith" detail="(480) 806-7675" onPress={contact.call} />
      </View>
    </ScrollView>
    </View>
  );
}
