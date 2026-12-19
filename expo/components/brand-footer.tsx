import { createElement } from "react";
import { Platform, View } from "react-native";

import { contact, Hairline, LinkRow, VisitBlock } from "@/components/brand";
import { Text } from "@/components/ui/Text";
import { useStudio } from "@/lib/studio-context";
import { router } from "expo-router";

/**
 * Full public footer: side-by-side Location & Hours, both Instagram handles,
 * Policies & FAQ, Text Faith, and the shared Oilgate brand footer element.
 */
export function SiteFooter() {
  const studio = useStudio();
  return (
    <View className="gap-item pt-group">
      <Hairline />
      <VisitBlock />
      <Hairline />
      <LinkRow icon="doc.text" label="Policies & FAQ" detail="Deposits, changes and how to prepare" onPress={() => router.push("/policies")} />
      <Hairline />
      <LinkRow icon="message" label="Text Faith" detail={studio.business.phone} onPress={contact.text} />
      {Platform.OS === "web" ? (
        <View className="pt-item">
          {createElement("oilgate-brand-footer", { brands: "crew ai" })}
          <Text className="sr-only">Powered by Oilgate AI &amp; Oilgate Crew</Text>
        </View>
      ) : null}
    </View>
  );
}
