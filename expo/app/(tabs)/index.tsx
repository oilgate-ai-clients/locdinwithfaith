import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useRef, useState } from "react";
import { FlatList, Platform, Pressable, ScrollView, type ScrollViewInstance, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PillButton, SectionTitle, StarRow, useTabBottomPadding } from "@/components/brand";
import { SiteFooter } from "@/components/brand-footer";
import { TOP_BAR_HEIGHT, TopBar } from "@/components/top-bar";
import { SkeletonBlock, SkeletonCard } from "@/components/ui/Skeleton";
import { Text } from "@/components/ui/Text";
import { useAuth } from "@/lib/auth";
import type { Service } from "@/lib/catalog";
import { DESKTOP_BREAKPOINT, DESKTOP_MAX_WIDTH, useWideStyle } from "@/lib/layout";
import { photos, servicePhoto } from "@/lib/photos";
import { useStudio } from "@/lib/studio-context";
import { useTopOnTabPress } from "@/lib/tab-top";
import { night } from "@/lib/theme";

function displayAuthor(name: string): string {
  const clean = name.trim();
  if (!clean) return "Verified client";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function MenuCard({ service }: { service: Service }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Book ${service.name}, ${service.price}`}
      onPress={() => router.push({ pathname: "/book", params: { service: service.key } })}
      className="w-[168px] gap-stack active:opacity-70"
    >
      <Image source={servicePhoto[service.key] ?? photos.styled} style={{ width: 168, height: 216 }} className="rounded-card" contentFit="cover" transition={200} />
      <View>
        <Text className="font-body-semibold text-[15px] leading-[20px] text-foreground">{service.name}</Text>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">
          {service.price} · {service.duration}
        </Text>
      </View>
    </Pressable>
  );
}

export default function FaithScreen() {
  const insets = useSafeAreaInsets();
  const studio = useStudio();
  const auth = useAuth();
  const bookable = studio.services.filter((s) => s.key !== "mobile");
  const mobileOffered = studio.menu.find((m) => m.key === "mobile")?.active !== false;
  const lead = bookable.find((s) => s.key === "retwist") ?? bookable[0];
  // Featured reviews first, then the newest.
  const reviews = [...studio.reviews]
    .sort((a, b) => Number(Boolean(studio.reviewMeta[b.id]?.featured)) - Number(Boolean(studio.reviewMeta[a.id]?.featured)))
    .slice(0, 6);
  const { height, width } = useWindowDimensions();
  // The hero photo is portrait (619 x 730). Covering a wide desktop window blew it up and cropped it hard, so from 900px
  // wide it keeps its own proportions on the right of the hero; phones keep the full-bleed cover. Same image either way.
  const HERO_ASPECT = 619 / 730;
  const sideHero = width >= DESKTOP_BREAKPOINT;
  const wide = useWideStyle();
  const heroHeight = Math.max(480, Math.round(height * 0.66));
  const heroImageWidth = Math.round(heroHeight * HERO_ASPECT);
  const heroContentMaxWidth = Math.min(480, Math.max(280, Math.min(width, DESKTOP_MAX_WIDTH) - heroImageWidth - 64));
  // The top bar floats over the photograph, and takes the ground once the photograph has scrolled away.
  const [pastHero, setPastHero] = useState(false);
  const homeScroll = useRef<ScrollViewInstance>(null);
  useTopOnTabPress(() => homeScroll.current?.scrollTo({ y: 0, animated: false }));
  const barEnd = heroHeight - insets.top - TOP_BAR_HEIGHT;
  // This tab runs its photograph under the status bar, so on the phones it clears the tab bar itself.
  const clearance = useTabBottomPadding();
  const bottom = Platform.OS === "web" ? clearance : insets.bottom + 88;

  return (
    <View className="flex-1 bg-background">
      <TopBar floating onNight={!pastHero} />
      <ScrollView
        ref={homeScroll}
        className="flex-1 bg-background"
        contentInsetAdjustmentBehavior="never"
        scrollEventThrottle={16}
        onScroll={(e) => {
          const past = e.nativeEvent.contentOffset.y >= barEnd;
          if (past !== pastHero) setPastHero(past);
        }}
        contentContainerStyle={{ paddingBottom: bottom }}
      >
        {pastHero ? <StatusBar style="auto" /> : <StatusBar style="light" />}
        <View style={{ height: heroHeight, backgroundColor: night.solid }}>
          {sideHero ? (
            <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center" }}>
              <View style={{ width: "100%", maxWidth: DESKTOP_MAX_WIDTH, flex: 1 }}>
                <Image
                  source={photos.hero}
                  style={{ position: "absolute", top: 0, bottom: 0, right: 0, width: heroImageWidth }}
                  contentFit="cover"
                  contentPosition="center"
                  accessibilityLabel="Faith retwisting a client's locs"
                />
              </View>
            </View>
          ) : (
            <Image
              source={photos.hero}
              style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
              contentFit="cover"
              contentPosition="top"
              accessibilityLabel="Faith retwisting a client's locs"
            />
          )}
          <LinearGradient colors={[night.veil, night.clear, night.clear, night.solid]} locations={[0, 0.22, 0.45, 0.96]} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
          <View style={[wide, { flex: 1, paddingHorizontal: 20, paddingBottom: 20, justifyContent: "flex-end" }]}>
            <View className="gap-inset" style={sideHero ? { width: "100%", maxWidth: heroContentMaxWidth } : undefined}>
              <View className="gap-stack">
                <Text accessibilityRole="header" className="font-display-italic text-[52px] leading-[56px] text-white">
                  Lock in your chair.
                </Text>
                <Text className="text-[15px] leading-[21px] text-white">
                  Retwists, styles and loc reattachments in Central Phoenix. At the studio, or Faith comes to you.
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push({ pathname: "/book", params: lead ? { service: lead.key } : {} })}
                className="min-h-[52px] items-center justify-center rounded-full bg-[#FF6BB5] px-margin active:opacity-80"
              >
                <Text className="font-body-semibold text-base text-black">{lead ? `Book ${lead.key === "retwist" ? "a " : ""}${lead.name} · ${lead.price}` : "Book with Faith"}</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <View style={wide} className="gap-group pt-group">
          <View className="gap-item">
            <View className="flex-row items-end justify-between px-margin">
              <SectionTitle>The menu</SectionTitle>
              <Pressable accessibilityRole="link" onPress={() => router.navigate("/services")} className="min-h-[44px] justify-end active:opacity-60">
                <Text className="font-body-medium text-[15px] text-primary">Prices and add-ons</Text>
              </Pressable>
            </View>
            <FlatList
              horizontal
              data={bookable}
              keyExtractor={(s) => s.key}
              renderItem={({ item }) => <MenuCard service={item} />}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}
            />
            <Text className="px-margin text-[13px] leading-[18px] text-muted-foreground">
              $20 deposit, $50 for reattachments. It goes toward your total.
            </Text>
          </View>

          {mobileOffered ? (
            <View className="gap-item px-margin">
              <SectionTitle>Faith comes to you</SectionTitle>
              <View className="flex-row gap-inset">
                <View className="flex-1">
                  <Text className="font-display text-[34px] leading-[40px] text-primary">+${studio.rules.travelUnder}</Text>
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">Under 30 minutes from Central Phoenix</Text>
                </View>
                <View className="flex-1">
                  <Text className="font-display text-[34px] leading-[40px] text-primary">+${studio.rules.travelOver}</Text>
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">30 minutes or more</Text>
                </View>
              </View>
              <PillButton quiet label="Book a mobile visit" onPress={() => router.push({ pathname: "/book", params: { location: "mobile" } })} />
            </View>
          ) : null}

          <Pressable accessibilityRole="button" accessibilityLabel="About Faith" onPress={() => router.push("/about")} className="mx-margin flex-row items-center gap-inset rounded-card bg-card p-inset active:opacity-70">
            <Image source={photos.avatar} style={{ width: 72, height: 72, borderRadius: 36 }} contentFit="cover" accessibilityLabel="Faith Cordero" />
            <View className="flex-1 gap-inline">
              <Text className="font-display-italic text-[22px] leading-[26px] text-card-foreground">Hey, I&apos;m Faith, your PHX Loctician</Text>
              <Text className="font-body-medium text-[13px] text-primary">Meet Faith</Text>
            </View>
          </Pressable>

          {auth.loading ? (
            <View accessibilityLabel="Loading account options" className="mx-margin min-h-[180px] justify-between gap-item rounded-card border-hairline border-primary/25 bg-card p-inset">
              <View className="gap-stack">
                <SkeletonBlock className="h-[26px] w-[55%] rounded-control" />
                <SkeletonBlock className="h-[16px] w-full rounded-control" />
                <SkeletonBlock className="h-[16px] w-[82%] rounded-control" />
              </View>
              <View className="flex-row flex-wrap gap-stack">
                <SkeletonBlock className="h-[52px] w-[184px] rounded-full" />
                <SkeletonBlock className="h-[52px] w-[104px] rounded-full" />
              </View>
            </View>
          ) : !auth.session ? (
            <View className="mx-margin min-h-[180px] justify-between gap-item rounded-card border-hairline border-primary/25 bg-card p-inset">
              <View className="gap-inline">
                <Text className="font-display text-[24px] leading-[28px] text-card-foreground">Create an account</Text>
                <Text className="text-[14px] leading-[20px] text-muted-foreground">
                  Save your info for faster booking, view upcoming appointments, upload loc photos, and rebook in one tap.
                </Text>
              </View>
              <View className="flex-row flex-wrap gap-stack">
                <PillButton label="Create free account" onPress={() => router.push({ pathname: "/sign-in", params: { mode: "up" } })} />
                <PillButton quiet label="Sign in" onPress={() => router.push("/sign-in")} />
              </View>
            </View>
          ) : null}

          {studio.loading && reviews.length === 0 ? (
            <View accessibilityLabel="Loading reviews" className="gap-item px-margin">
              <SectionTitle>From the chair</SectionTitle>
              <SkeletonCard />
              <SkeletonCard />
            </View>
          ) : studio.reviewsError || reviews.length ? (
            <View className="gap-item px-margin">
              <SectionTitle>From the chair</SectionTitle>
              {studio.reviewsError ? (
                <View accessibilityRole="alert" className="gap-item rounded-card bg-card p-inset">
                  <Text className="text-[15px] leading-[21px] text-card-foreground">
                    Reviews could not be loaded right now.
                  </Text>
                  <PillButton quiet label="Retry" onPress={studio.reload} className="self-start" />
                </View>
              ) : null}
              {reviews.map((r) => {
                const rawRating = Number(r.rating);
                const validRating = Number.isFinite(rawRating) && rawRating >= 1 && rawRating <= 5 ? Math.round(rawRating) : null;
                const comment = (r.comment ?? "").trim();
                return (
                  <View key={r.id} className="gap-stack rounded-card bg-card p-inset">
                    <View className="flex-row items-center justify-between gap-item">
                      <Text className="flex-1 font-body-semibold text-[16px] text-card-foreground">{displayAuthor(r.author_name)}</Text>
                      {validRating !== null ? (
                        <View className="flex-row items-center gap-[6px]">
                          <StarRow rating={validRating} size={14} />
                          <Text className="font-body-semibold text-[13px] text-primary">{validRating}/5</Text>
                        </View>
                      ) : null}
                    </View>
                    {comment ? (
                      <Text className="text-[15px] leading-[21px] text-card-foreground">{comment}</Text>
                    ) : validRating !== null ? (
                      <Text className="text-[14px] italic leading-[20px] text-muted-foreground">{validRating}-star rating</Text>
                    ) : null}
                    {studio.reviewMeta[r.id]?.reply ? (
                      <Text className="text-[13px] leading-[18px] text-muted-foreground">Faith: {studio.reviewMeta[r.id]?.reply}</Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}

          <View className="gap-item px-margin">
            <SectionTitle>Visit</SectionTitle>
            <SiteFooter />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
