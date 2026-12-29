import { View } from "react-native";

import { contact, Hairline, LinkRow, VisitBlock } from "@/components/brand";
import { useStudio } from "@/lib/studio-context";
import { router } from "expo-router";

/**
 * Full public footer: Location & Hours, Instagram handles,
 * Policies & FAQ, and Text Faith.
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
    </View>
  );
}
