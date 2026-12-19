import { router } from "expo-router";
import { FlatList, View } from "react-native";

import { PillButton, ScreenTitle, useTabBottomPadding } from "@/components/brand";
import { SiteFooter } from "@/components/brand-footer";
import { TopBar } from "@/components/top-bar";
import { Text } from "@/components/ui/Text";
import type { Service } from "@/lib/catalog";
import { useIsDesktop, useWideStyle } from "@/lib/layout";
import { money } from "@/lib/pricing";
import { useStudio } from "@/lib/studio-context";

function bookLabel(service: Service) {
  if (service.key === "mobile") return "Book a Mobile Visit";
  if (service.key === "treatment") return "Book a Treatment";
  if (service.key === "all3") return "Book All 3";
  return `Book ${service.name}`;
}

function ServiceEntry({ service }: { service: Service }) {
  const details = [
    ...(service.choices?.map((c) => ({ key: c.key, name: c.name, value: c.detail.startsWith("$") || c.detail.startsWith("Starting") ? c.detail : `${money(c.price)} · ${c.detail}` })) ?? []),
    ...service.addOns.map((a) => ({ key: `add-${a.key}`, name: a.detail ? `${a.name} · ${a.detail}` : a.name, value: `+${money(a.price)}` })),
  ];
  return (
    <View className="gap-item rounded-card bg-card p-inset">
      <View className="flex-row items-start justify-between gap-item">
        <Text accessibilityRole="header" className="flex-1 font-display text-[28px] leading-[32px] text-card-foreground">
          {service.name}
        </Text>
        <Text className="font-display-italic text-[28px] leading-[32px] text-primary">{service.price}</Text>
      </View>
      <Text className="text-[13px] leading-[18px] text-muted-foreground">
        {service.duration} · {money(service.deposit)} deposit toward your total
      </Text>
      <Text className="text-[15px] leading-[21px] text-card-foreground">{service.desc}</Text>
      {details.length ? (
        <View>
          {details.map((d, i) => (
            <View key={d.key}>
              {i ? <View className="h-hairline bg-foreground/15" /> : null}
              <View className="min-h-[40px] flex-row items-center justify-between gap-item">
                <Text className="flex-1 text-[15px] text-card-foreground">{d.name}</Text>
                <Text className="font-body-medium text-[15px] text-card-foreground">{d.value}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      <PillButton
        quiet
        label={bookLabel(service)}
        onPress={() => router.push({ pathname: "/book", params: service.key === "mobile" ? { location: "mobile" } : { service: service.key } })}
      />
    </View>
  );
}

export default function ServicesScreen() {
  const bottom = useTabBottomPadding();
  const wide = useWideStyle();
  const cols = useIsDesktop() ? 2 : 1;
  const { services } = useStudio();
  return (
    <View className="flex-1 bg-background">
    <TopBar />
    <FlatList
      key={cols}
      numColumns={cols}
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      data={services}
      keyExtractor={(s) => s.key}
      columnWrapperStyle={cols > 1 ? { gap: 16 } : undefined}
      renderItem={({ item }) => (<View style={cols > 1 ? { flex: 1 } : undefined}><ServiceEntry service={item} /></View>)}
      ListHeaderComponent={<ScreenTitle detail="Studio or mobile across the Phoenix metro. Balance is due at your appointment.">Services</ScreenTitle>}
      ListFooterComponent={<SiteFooter />}
      contentContainerStyle={[wide, { paddingBottom: bottom, paddingHorizontal: 20, gap: 12 }]}
    />
    </View>
  );
}
