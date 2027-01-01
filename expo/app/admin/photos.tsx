import { randomUUID } from "expo-crypto";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, Field, Group, IconButton, LoadFailed, Loading, Nothing, Panel, Problem, Tag } from "@/components/admin";
import { PillButton } from "@/components/brand";
import { SegmentedControl } from "@/components/native";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { combineLoadState, retryFailedSources } from "@/lib/admin-load-state";
import { clientPhotoSignedUrl, deleteClientPhoto, deleteSiteImage, readClientPhotos, readSiteImages, saveSiteImage, uploadSitePhoto } from "@/lib/api";
import { useWideStyle } from "@/lib/layout";
import { gallery } from "@/lib/photos";
import { canPickPhoto, pickPhoto } from "@/lib/pick-photo";
import { moveEntry } from "@/lib/studio";
import { PORTFOLIO_PREFIX, portfolioFrom, type PortfolioPhoto, SETTING, useStudio } from "@/lib/studio-context";
import { useLoad } from "@/lib/use-load";

export default function PhotosScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const studio = useStudio();
  const toast = useToast();
  const wide = useWideStyle(960);
  const [tab, setTab] = useState<"portfolio" | "clients">("portfolio");
  const images = useLoad(readSiteImages, []);
  const clientPhotos = useLoad(async () => {
    const rows = await readClientPhotos();
    return Promise.all(
      rows.map(async (r) => ({
        ...r,
        displayUrl: await clientPhotoSignedUrl(r.storage_path).catch(() => ""),
      })),
    );
  }, []);

  const [open, setOpen] = useState<string | undefined>();
  const [draft, setDraft] = useState({ caption: "", instagram: "", service: "" });
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  const portfolioLoad = combineLoadState(images, admin);
  const portfolio = portfolioFrom(admin.settings, images.data ?? []);
  const serviceOptions = [{ label: "None", value: "" }, ...studio.menu.filter((m) => m.active && m.key !== "mobile").map((m) => ({ label: m.name, value: m.key }))];

  async function persist(next: PortfolioPhoto[], done: string) {
    if (portfolioLoad.blocked) return;
    setProblem(undefined);
    try {
      await admin.saveSetting({ [SETTING.portfolio]: JSON.stringify(next) });
      images.reload();
      toast.show({ message: done, symbol: "checkmark.circle" });
      return true;
    } catch {
      setProblem("That could not be saved. Check your connection and try again.");
      return false;
    }
  }

  async function add() {
    if (portfolioLoad.blocked) return;
    setProblem(undefined);
    try {
      const picked = await pickPhoto();
      if (!picked) return;
      setAdding(true);
      const slot = `${PORTFOLIO_PREFIX}${randomUUID().slice(0, 8)}`;
      const extension = picked.contentType.split("/")[1]?.replace("jpeg", "jpg") ?? "jpg";
      const url = await uploadSitePhoto(`${slot}.${extension}`, picked.uri, picked.contentType);
      await saveSiteImage(slot, url);
      await persist([{ slot, url, caption: "", service: "", instagram: "", featured: false, hidden: false, aspect: picked.aspect }, ...portfolio], "Photo added");
      setDraft({ caption: "", instagram: "", service: "" });
      setOpen(slot);
    } catch {
      setProblem("The photo could not be added. Check your connection and try again.");
    } finally {
      setAdding(false);
    }
  }

  async function setHidden(photo: PortfolioPhoto, hidden: boolean) {
    if (portfolioLoad.blocked) return;
    try {
      if (hidden) await deleteSiteImage(photo.slot);
      else await saveSiteImage(photo.slot, photo.url);
      await persist(portfolio.map((p) => (p.slot === photo.slot ? { ...p, hidden } : p)), hidden ? "Photo hidden from visitors" : "Photo shown to visitors");
    } catch {
      setProblem("That could not be saved. Check your connection and try again.");
    }
  }

  async function remove(photo: PortfolioPhoto) {
    if (portfolioLoad.blocked) return;
    try {
      await deleteSiteImage(photo.slot);
      await persist(portfolio.filter((p) => p.slot !== photo.slot), "Photo removed");
    } catch {
      setProblem("The photo could not be removed. Check your connection and try again.");
    }
  }

  async function saveDraft(photo: PortfolioPhoto) {
    if (saving || portfolioLoad.blocked) return;
    const link = draft.instagram.trim();
    if (link && !/^https:\/\/(www\.)?instagram\.com\//i.test(link)) {
      setProblem("Paste the post's link from Instagram, starting with https://www.instagram.com/");
      return;
    }
    setSaving(true);
    try {
      const ok = await persist(
        portfolio.map((p) => (p.slot === photo.slot ? { ...p, caption: draft.caption.trim(), instagram: link, service: draft.service } : p)),
        "Photo details saved",
      );
      if (ok) setOpen(undefined);
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }]}>
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { label: "Portfolio", value: "portfolio" },
            { label: "Client photos", value: "clients" },
          ]}
        />
        <Problem>{problem}</Problem>
        {tab === "portfolio" ? (
          <>
            <PillButton label={adding ? "Adding photo…" : "Add a photo to live gallery"} disabled={adding || !canPickPhoto || portfolioLoad.blocked} onPress={add} />
            {canPickPhoto ? null : <Text className="text-[13px] leading-[18px] text-muted-foreground">Adding photos needs the newest version of this app on your phone.</Text>}

            <Group title="Uploaded live photos">
              {portfolioLoad.loading ? (
                <Loading />
              ) : portfolioLoad.failed ? (
                <LoadFailed what="The portfolio" onRetry={() => retryFailedSources(images, admin)} />
              ) : portfolio.length ? (
                portfolio.map((p, i) => (
                  <Panel key={p.slot} className="gap-stack py-item">
                    <View className="flex-row items-center gap-item">
                      <Image source={{ uri: p.url }} style={{ width: 64, height: 80 }} className="rounded-control" contentFit="cover" accessibilityLabel={p.caption || "Portfolio photo"} />
                      <View className="flex-1 gap-inline">
                        <Text className="font-body-semibold text-[15px] leading-[20px] text-card-foreground">{p.caption || p.slot}</Text>
                        <Text className="text-[13px] leading-[18px] text-muted-foreground">{studio.menu.find((m) => m.key === p.service)?.name ?? "No service linked"}</Text>
                        <View className="flex-row gap-stack">
                          {p.featured ? <Tag strong label="Featured" /> : null}
                          {p.hidden ? <Tag label="Hidden" /> : null}
                        </View>
                      </View>
                      <IconButton icon="chevron.up" label="Move photo up" disabled={i === 0} onPress={() => persist(moveEntry(portfolio, i, i - 1), "Order saved")} />
                      <IconButton icon="chevron.down" label="Move photo down" disabled={i === portfolio.length - 1} onPress={() => persist(moveEntry(portfolio, i, i + 1), "Order saved")} />
                    </View>
                    {open === p.slot ? (
                      <View className="gap-item">
                        <Field label="Caption" value={draft.caption} onChangeText={(t) => setDraft({ ...draft, caption: t })} maxLength={120} />
                        <View className="gap-stack">
                          <Text className="font-body-medium text-[13px] leading-[18px] text-muted-foreground">Book This Look opens</Text>
                          <Chips label="Service" options={serviceOptions} value={draft.service} onChange={(v) => setDraft({ ...draft, service: v })} />
                        </View>
                        <Field label="Instagram post link (optional)" value={draft.instagram} onChangeText={(t) => setDraft({ ...draft, instagram: t })} autoCapitalize="none" keyboardType="url" placeholder={`https://www.instagram.com/${studio.business.instagram}/`} />
                        <View className="flex-row gap-stack">
                          <Button disabled={saving} onPress={() => saveDraft(p)}>{saving ? "Saving..." : "Save details"}</Button>
                          <Button variant="ghost" disabled={saving} onPress={() => setOpen(undefined)}>Cancel</Button>
                        </View>
                      </View>
                    ) : (
                      <View className="flex-row flex-wrap gap-stack">
                        <Button variant="tinted" onPress={() => { setDraft({ caption: p.caption, instagram: p.instagram, service: p.service }); setOpen(p.slot); }}>Edit</Button>
                        <Button variant="tinted" onPress={() => persist(portfolio.map((x) => (x.slot === p.slot ? { ...x, featured: !x.featured } : x)), p.featured ? "No longer featured" : "Photo featured")}>{p.featured ? "Unfeature" : "Feature"}</Button>
                        <Button variant="tinted" onPress={() => setHidden(p, !p.hidden)}>{p.hidden ? "Show" : "Hide"}</Button>
                        <Button variant="ghost" onPress={() => remove(p)}>Remove</Button>
                      </View>
                    )}
                  </Panel>
                ))
              ) : (
                <Nothing>No custom photos uploaded to Supabase yet. Your built-in studio gallery photos below are live right now — tap &quot;Add a photo to live gallery&quot; to upload more.</Nothing>
              )}
            </Group>

            <Group title="Live studio gallery (bundled)">
              <View className="flex-row flex-wrap gap-item">
                {gallery.map((g) => (
                  <Panel key={g.id} className="w-[160px] gap-stack p-stack">
                    <Image source={g.source} style={{ width: 144, height: 170 }} className="rounded-control" contentFit="cover" accessibilityLabel={g.caption} />
                    <Text className="font-body-semibold text-[14px] text-card-foreground">{g.caption}</Text>
                    <Tag label="Live on Gallery" />
                  </Panel>
                ))}
              </View>
            </Group>
          </>
        ) : clientPhotos.loading ? (
          <Loading />
        ) : clientPhotos.failed ? (
          <LoadFailed what="Client photos" onRetry={clientPhotos.reload} />
        ) : clientPhotos.data?.length ? (
          clientPhotos.data.map((p) => (
            <Panel key={p.id} className="flex-row items-center gap-item py-item">
              {p.displayUrl ? <Image source={{ uri: p.displayUrl }} style={{ width: 64, height: 80 }} className="rounded-control" contentFit="cover" accessibilityLabel={p.caption || "Client photo"} /> : null}
              <View className="flex-1 gap-inline">
                <Text className="font-body-semibold text-[15px] leading-[20px] text-card-foreground">{p.user_email || "Client"}</Text>
                <Text className="text-[13px] leading-[18px] text-muted-foreground">{{ consultation: "Consultation", current_locs: "Current locs", inspo: "Inspiration" }[p.category] ?? p.category}</Text>
                {p.caption ? <Text className="text-[13px] leading-[18px] text-card-foreground">{p.caption}</Text> : null}
                <View className="flex-row gap-stack">
                  {p.user_email ? <Button variant="tinted" onPress={() => router.push({ pathname: "/admin/client", params: { key: p.user_email.toLowerCase() } })}>Client</Button> : null}
                  <Button variant="ghost" onPress={() => deleteClientPhoto(p).then(() => { clientPhotos.reload(); toast.show({ message: "Photo removed", symbol: "checkmark.circle" }); }).catch(() => setProblem("The photo could not be removed. Try again."))}>Remove</Button>
                </View>
              </View>
            </Panel>
          ))
        ) : (
          <Nothing>Photos clients upload from their accounts show here.</Nothing>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
