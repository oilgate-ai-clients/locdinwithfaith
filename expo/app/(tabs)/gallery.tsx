import { Image } from "expo-image";
import { router } from "expo-router";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";
import { useRef, useState } from "react";
import { FlatList, Modal, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { contact, openLink, PillButton, ScreenTitle, useTabBottomPadding } from "@/components/brand";
import { SiteFooter } from "@/components/brand-footer";
import { TopBar } from "@/components/top-bar";
import { SkeletonBlock } from "@/components/ui/Skeleton";
import { Text } from "@/components/ui/Text";
import { useColumns, useWideStyle } from "@/lib/layout";
import { gallery, type GalleryItem } from "@/lib/photos";
import { symbolProps } from "@/lib/symbols";
import { useStudio } from "@/lib/studio-context";
import { useTopOnTabPress } from "@/lib/tab-top";
import { night, useThemeColors } from "@/lib/theme";

export default function GalleryScreen() {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const bottom = useTabBottomPadding();
  const window = useWindowDimensions();
  const wide = useWideStyle();
  const { columns, width } = useColumns(150);
  const [open, setOpen] = useState<GalleryItem | undefined>();
  const list = useRef<FlatList<GalleryItem>>(null);
  useTopOnTabPress(() => list.current?.scrollToOffset({ offset: 0, animated: false }));
  const close = () => setOpen(undefined);
  const studio = useStudio();
  // Faith's uploaded portfolio leads, featured photos first; her bundled photographs follow.
  const uploaded: GalleryItem[] = [...studio.portfolio]
    .filter((p) => !p.hidden)
    .sort((a, b) => Number(b.featured) - Number(a.featured))
    .map((p) => ({ id: p.slot, source: { uri: p.url }, aspect: p.aspect || 0.8, caption: p.caption, book: p.service, bookLabel: "Book This Look", instagram: p.instagram || undefined }));
  const items = [...uploaded, ...gallery];
  const showGalleryLoading = studio.loading && uploaded.length === 0;
  const showGalleryError = !studio.loading && (studio.imagesError || studio.settingsError);

  function book(item: GalleryItem) {
    close();
    // A photo never picks the visit location or a travel fee: the customer chooses Studio or Mobile in booking. A photo
    // tagged "mobile" (Faith at work on a house call) books with no service or location preselected.
    router.push({ pathname: "/book", params: item.book && item.book !== "mobile" ? { service: item.book, from: "gallery" } : { from: "gallery" } });
  }

  // The photo keeps its own shape, as tall as leaves room for the two actions.
  const cardWidth = Math.min(window.width - 40, 420);
  const photoHeight = open ? Math.min((cardWidth - 32) / open.aspect, window.height - insets.top - insets.bottom - 300) : 0;

  return (
    <View className="flex-1 bg-background">
      <TopBar />
      <FlatList
        ref={list}
        key={columns}
        numColumns={columns}
        contentInsetAdjustmentBehavior="automatic"
        data={items}
        keyExtractor={(g) => g.id}
        columnWrapperStyle={columns > 1 ? { gap: 12 } : undefined}
        contentContainerStyle={[wide, { paddingBottom: bottom, paddingHorizontal: 20, gap: 12 }]}
        ListHeaderComponent={
          <View className="gap-item pb-inline">
            <ScreenTitle detail="Faith's own work, from the chair. Tap a photo to book the look.">Gallery</ScreenTitle>
            {showGalleryLoading ? (
              <View accessibilityLabel="Loading studio photos" className="gap-stack rounded-card bg-card p-inset">
                <SkeletonBlock className="h-[16px] w-[52%]" />
              </View>
            ) : showGalleryError ? (
              <View accessibilityRole="alert" className="gap-item rounded-card bg-card p-inset">
                <Text className="text-[15px] leading-[21px] text-card-foreground">
                  Uploaded studio photos could not be loaded right now.
                </Text>
                <PillButton quiet label="Retry" onPress={studio.reload} className="self-start" />
              </View>
            ) : null}
          </View>
        }
        ListFooterComponent={<SiteFooter />}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" accessibilityLabel={`${item.caption || "Photo"}, open photo`} onPress={() => setOpen(item)} className="gap-stack active:opacity-70" style={{ width }}>
            <Image source={item.source} style={{ width, height: width * 1.3 }} className="rounded-card" contentFit="cover" transition={200} />
            {item.caption ? <Text className="font-body-medium text-[13px] text-foreground">{item.caption}</Text> : null}
          </Pressable>
        )}
      />
      <Modal visible={Boolean(open)} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
        {open ? (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingTop: insets.top, paddingBottom: insets.bottom }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close photo" onPress={close} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: night.veil }} />
            <View accessibilityViewIsModal className="gap-item rounded-hero bg-card p-inset" style={{ width: cardWidth }}>
              <View className="flex-row items-center justify-between">
                <Text accessibilityRole="header" className="flex-1 font-display-italic text-[28px] leading-[34px] text-card-foreground">
                  {open.caption || "From the chair"}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} className="min-h-[44px] min-w-[44px] items-end justify-center active:opacity-60">
                  <SymbolView {...symbolProps("xmark")} size={18} tintColor={colors.cardForeground} />
                </Pressable>
              </View>
              <Image source={open.source} style={{ width: cardWidth - 32, height: photoHeight }} className="rounded-card" contentFit="cover" accessibilityLabel={open.caption || "Faith's work"} />
              <PillButton label="Book This Look" onPress={() => book(open)} />
              <PillButton quiet label="View on Instagram" onPress={open.instagram ? () => openLink(open.instagram ?? "") : contact.instagram} />
            </View>
          </View>
        ) : null}
      </Modal>
    </View>
  );
}
