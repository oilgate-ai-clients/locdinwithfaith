import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Fact, Field, Group, LoadFailed, Loading, Nothing, Panel, Problem, StatGrid, usd } from "@/components/admin";
import { BookingRowCard } from "@/components/admin-booking";
import { openLink } from "@/components/brand";
import { Toggle } from "@/components/native";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { clientPhotoSignedUrl, deleteClientPhoto, dialNumber, readClientPhotos } from "@/lib/api";
import { appointmentLabel } from "@/lib/availability";
import { roster, stateOf } from "@/lib/bookings";
import { useWideStyle } from "@/lib/layout";
import { parseJson } from "@/lib/studio";
import { SETTING } from "@/lib/studio-context";
import { useLoad } from "@/lib/use-load";

export default function ClientScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const toast = useToast();
  const wide = useWideStyle(960);

  const client = useMemo(
    () => roster(admin.bookings, admin.profiles, admin.outcomes, Date.now(), admin.clientPrefs).find((c) => c.key === key),
    [admin.bookings, admin.profiles, admin.outcomes, admin.clientPrefs, key],
  );

  const photos = useLoad(async () => {
    const rows = await readClientPhotos();
    return Promise.all(
      rows.map(async (r) => ({
        ...r,
        displayUrl: r.public_url || (await clientPhotoSignedUrl(r.storage_path).catch(() => "")),
      })),
    );
  }, []);

  const saved = parseJson<Record<string, string>>(admin.settings[SETTING.stylistNotes], {})[key] ?? "";
  const [notes, setNotes] = useState(saved);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  useEffect(() => setNotes(saved), [saved]);

  if (admin.loading) return <View style={wide} className="p-margin"><Loading /></View>;
  if (admin.failed) return <View style={wide} className="p-margin"><LoadFailed what="This client" onRetry={admin.reload} /></View>;
  if (!client) return <View style={wide} className="p-margin"><Nothing>This client is no longer in the studio&apos;s records.</Nothing></View>;

  const theirs = (photos.data ?? []).filter(
    (p) => (client.userId && p.user_id === client.userId) || (client.email && p.user_email.toLowerCase() === client.email.toLowerCase()),
  );
  const completedCount = client.bookings.filter((b) => stateOf(b, admin.outcomes) === "completed").length;
  const noShowCount = client.bookings.filter((b) => stateOf(b, admin.outcomes) === "no_show").length;

  async function togglePref(kind: "email" | "sms", nextVal: boolean) {
    if (!client) return;
    setSavingPrefs(true);
    setProblem(undefined);
    try {
      await admin.saveClientPrefs(client, {
        emailUpdates: kind === "email" ? nextVal : client.emailUpdates,
        smsUpdates: kind === "sms" ? nextVal : client.smsUpdates,
      });
      toast.show({
        message: `${kind === "email" ? "Email" : "Text"} updates turned ${nextVal ? "on" : "off"}`,
        symbol: "checkmark.circle",
      });
    } catch {
      setProblem("Communication preference could not be saved. Check your connection and try again.");
    } finally {
      setSavingPrefs(false);
    }
  }

  async function saveNotes() {
    setProblem(undefined);
    try {
      const all = parseJson<Record<string, string>>(admin.settings[SETTING.stylistNotes], {});
      await admin.saveSetting({ [SETTING.stylistNotes]: JSON.stringify({ ...all, [key]: notes.trim() }) });
      toast.show({ message: "Stylist notes saved", symbol: "checkmark.circle" });
    } catch {
      setProblem("The notes could not be saved. Check your connection and try again.");
    }
  }

  async function removePhoto(photo: (typeof theirs)[number]) {
    try {
      await deleteClientPhoto(photo);
      photos.reload();
      toast.show({ message: "Photo removed", symbol: "checkmark.circle" });
    } catch {
      toast.show({ message: "The photo could not be removed. Try again.", symbol: "exclamationmark.triangle" });
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 24 }]}>
        <View className="gap-item">
          <Text accessibilityRole="header" className="font-display-italic text-[34px] leading-[40px] text-foreground">
            {client.name || client.email || "Client"}
          </Text>
          <View className="flex-row flex-wrap gap-stack">
            {client.phone ? <Button variant="tinted" onPress={() => openLink(`tel:${dialNumber(client.phone)}`)}>Call</Button> : null}
            {client.phone ? <Button variant="tinted" onPress={() => openLink(`sms:${dialNumber(client.phone)}`)}>Text</Button> : null}
            {client.email ? <Button variant="tinted" onPress={() => openLink(`mailto:${client.email}`)}>Email</Button> : null}
          </View>
        </View>

        <StatGrid
          stats={[
            { label: "Booked value", value: usd(client.booked) },
            { label: "Deposits received", value: usd(client.collected) },
            { label: "Still owed", value: usd(client.outstanding) },
            { label: "Completed visits", value: String(completedCount) },
            { label: "No-shows", value: String(noShowCount) },
          ]}
        />

        <Panel>
          {client.phone ? <Fact label="Phone" value={client.phone} /> : null}
          {client.email ? <Fact label="Email" value={client.email} /> : null}
          <Fact label="Last completed visit" value={client.lastVisit ? appointmentLabel(client.lastVisit) : "None yet"} />
          {client.nextVisit ? <Fact label="Next appointment" value={appointmentLabel(client.nextVisit)} /> : null}
          {client.preferredService ? <Fact label="Books most" value={client.preferredService} /> : null}
          <Fact label="Usually" value={client.prefers === "mobile" ? "Mobile visit" : "Studio"} />
          <Fact label="Total bookings" value={String(client.bookings.length)} />
        </Panel>

        <Group title="Communication preferences">
          <Panel>
            <Toggle
              label="Email updates"
              detail="Appointment confirmations, reminders & tips"
              value={client.emailUpdates}
              disabled={savingPrefs}
              onChange={(v) => togglePref("email", v)}
            />
            <Toggle
              label="Text updates"
              detail="SMS appointment reminders"
              value={client.smsUpdates}
              disabled={savingPrefs}
              onChange={(v) => togglePref("sms", v)}
            />
          </Panel>
          <Problem>{problem}</Problem>
        </Group>

        <Group title="Stylist notes">
          <Field label="Loc size, parting, products, sensitivities" value={notes} onChangeText={setNotes} multiline className="min-h-[120px]" textAlignVertical="top" />
          <Button variant="tinted" disabled={notes.trim() === saved} onPress={saveNotes}>
            Save notes
          </Button>
        </Group>

        <Group title="Loc Photos">
          {photos.loading ? (
            <Loading rows={1} />
          ) : photos.failed ? (
            <LoadFailed what="This client's photos" onRetry={photos.reload} />
          ) : theirs.length ? (
            <View className="flex-row flex-wrap gap-item">
              {theirs.map((p) => (
                <View key={p.id} className="w-[150px] gap-inline">
                  {p.displayUrl ? <Image source={{ uri: p.displayUrl }} style={{ width: 150, height: 190 }} className="rounded-card" contentFit="cover" accessibilityLabel={p.caption || "Client photo"} /> : null}
                  {p.caption ? <Text className="text-[13px] leading-[18px] text-foreground">{p.caption}</Text> : null}
                  <Button variant="ghost" onPress={() => removePhoto(p)}>
                    Remove
                  </Button>
                </View>
              ))}
            </View>
          ) : (
            <Nothing>Photos this client uploads from their account show here.</Nothing>
          )}
        </Group>

        <Group title="Booking history">
          {client.bookings.length ? client.bookings.map((b) => <BookingRowCard key={b.id} booking={b} outcomes={admin.outcomes} />) : <Nothing>No booking yet.</Nothing>}
        </Group>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
