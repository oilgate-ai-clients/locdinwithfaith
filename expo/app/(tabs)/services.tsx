import { router } from "expo-router";
import { useRef } from "react";
import { FlatList, View } from "react-native";

import { PillButton, ScreenTitle, useTabBottomPadding } from "@/components/brand";
import { SiteFooter } from "@/components/brand-footer";
import { TopBar } from "@/components/top-bar";
import { Text } from "@/components/ui/Text";
import type { Service } from "@/lib/catalog";
import { useIsDesktop, useWideStyle } from "@/lib/layout";
import { addOnDetail, money } from "@/lib/pricing";
import { useStudio } from "@/lib/studio-context";
import { useTopOnTabPress } from "@/lib/tab-top";

function bookLabel(service: Service) {
  if (service.key === "treatment") return "Book a Treatment";
  if (service.key === "all3") return "Book All 3";
  return `Book ${service.name}`;
}

/**
 * How a service relates to the rest of the menu, written only from the menu's own names and prices. Treatments: online
 * booking takes one on its own; pairing one with a loc service needs Faith's confirmation, because no combined price,
 * time or deposit rule is published yet.
 */
export function relationNote(service: Service, all: Service[]): string | undefined {
  if (service.key === "all3") {
    const retwist = all.find((s) => s.key === "retwist");
    const wash = retwist?.addOns.find((a) => a.key === "wash");
    if (!retwist) return undefined;
    return `One visit with everything listed. For comparison, ${retwist.name} on its own is ${retwist.price}${wash ? ` and Wash is a +${money(wash.price)} add-on there` : ""}.`;
  }
  if (service.key === "treatment") {
    return "Book a treatment on its own online. Want one with a loc service? Ask for it in your booking notes. That is a request only: it is not in your quoted price, time or reserved slot until Faith confirms it.";
  }
  return undefined;
}

function ServiceEntry({ service, all }: { service: Service; all: Service[] }) {
  const note = relationNote(service, all);
  const details = [
    ...(service.choices?.map((c) => ({ key: c.key, name: c.name, value: c.detail.startsWith("$") || c.detail.startsWith("Starting") ? c.detail : `${money(c.price)} · ${c.detail}` })) ?? []),
    ...service.addOns.map((a) => ({ key: `add-${a.key}`, name: `${a.name} · ${addOnDetail(a)}`, value: `+${money(a.price)}` })),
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
      {note ? <Text className="text-[14px] leading-[20px] text-muted-foreground">{note}</Text> : null}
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
        onPress={() => router.push({ pathname: "/book", params: { service: service.key } })}
      />
    </View>
  );
}

export default function ServicesScreen() {
  const bottom = useTabBottomPadding();
  const wide = useWideStyle();
  const cols = useIsDesktop() ? 2 : 1;
  const { services, menu, rules } = useStudio();
  const list = useRef<FlatList<Service>>(null);
  useTopOnTabPress(() => list.current?.scrollToOffset({ offset: 0, animated: false }));
  // Mobile Visit is a visit-mode add-on, never a standalone service card.
  const bookable = services.filter((s) => s.key !== "mobile");
  const mobileOffered = menu.find((m) => m.key === "mobile")?.active !== false;

  return (
    <View className="flex-1 bg-background">
      <TopBar />
      <FlatList
        ref={list}
        key={cols}
        numColumns={cols}
        className="flex-1 bg-background"
        contentInsetAdjustmentBehavior="automatic"
        data={bookable}
        keyExtractor={(s) => s.key}
        columnWrapperStyle={cols > 1 ? { gap: 16 } : undefined}
        renderItem={({ item }) => (
          <View style={cols > 1 ? { flex: 1 } : undefined}>
            <ServiceEntry service={item} all={bookable} />
          </View>
        )}
        ListHeaderComponent={<ScreenTitle detail="At the studio or mobile across the Phoenix metro. Balance can be paid upfront or after your appointment.">Services</ScreenTitle>}
        ListFooterComponent={
          <View className="gap-item pt-stack">
            {mobileOffered ? (
              <View className="gap-item rounded-card border-hairline border-primary/30 bg-card p-inset">
                <View className="flex-row items-start justify-between gap-item">
                  <View className="flex-1 gap-inline">
                    <Text accessibilityRole="header" className="font-display text-[26px] leading-[30px] text-card-foreground">
                      Mobile Visit Add-On
                    </Text>
                    <Text className="text-[13px] leading-[18px] text-muted-foreground">
                      Available as a visit mode for any service above
                    </Text>
                  </View>
                  <Text className="font-display-italic text-[24px] leading-[28px] text-primary">
                    +{money(rules.travelUnder)} / +{money(rules.travelOver)}
                  </Text>
                </View>
                <Text className="text-[15px] leading-[21px] text-card-foreground">
                  Faith comes to you across the Phoenix metro. +{money(rules.travelUnder)} when under 30 minutes away, or +{money(rules.travelOver)} at 30 minutes or more. Pick Mobile visit in Step 1 of booking.
                </Text>
                <PillButton label="Book a mobile visit" onPress={() => router.push({ pathname: "/book", params: { location: "mobile" } })} />
              </View>
            ) : null}
            <SiteFooter />
          </View>
        }
        contentContainerStyle={[wide, { paddingBottom: bottom, paddingHorizontal: 20, gap: 12 }]}
      />
    </View>
  );
}
