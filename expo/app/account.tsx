import { Redirect, router } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, Fact, Field, Group, LoadFailed, Loading, Nothing, Panel, Problem, Tag, usd } from "@/components/admin";
import { PillButton, ScreenTitle } from "@/components/brand";
import { Toggle } from "@/components/native";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import * as ImagePicker from "expo-image-picker";
import { Image } from "expo-image";
import { clientPhotoSignedUrl, readMyBookings, readMyClientPhotos, readMyProfile, requestChange, saveMyProfile, uploadClientPhoto } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { appointmentLabel } from "@/lib/availability";
import { type Booking, isBlock, serviceParts, splitByTime, startOf } from "@/lib/bookings";
import { readable } from "@/lib/layout";
import { useStudio } from "@/lib/studio-context";
import { useLoad } from "@/lib/use-load";

const PREFERRED = ["retwist", "all3", "reattach", "fullhead", "treatment", "mobile"] as const;
type Preferred = (typeof PREFERRED)[number];

function Appointment({ booking, upcoming, onRebook }: { booking: Booking; upcoming: boolean; onRebook: () => void }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [asked, setAsked] = useState(booking.client_change_request);
  const [problem, setProblem] = useState<string | undefined>();
  const at = startOf(booking);

  async function send() {
    if (note.trim().length < 3) return setProblem("Say what you would like changed.");
    try {
      if (!(await requestChange(booking.id, note.trim()))) throw new Error("refused");
      setAsked(note.trim());
      setAsking(false);
      toast.show({ message: "Change request sent to Faith", symbol: "checkmark.circle" });
    } catch {
      setProblem("Your request could not be sent. Check your connection and try again.");
    }
  }

  return (
    <Panel className="gap-stack py-inset">
      <View className="flex-row items-start justify-between gap-item">
        <Text className="flex-1 font-body-semibold text-[17px] leading-[22px] text-card-foreground">{serviceParts(booking.service_name).service}</Text>
        {upcoming ? <Tag strong={booking.status === "confirmed"} label={booking.status === "confirmed" ? "Confirmed" : "Awaiting deposit"} /> : null}
      </View>
      <Text className="text-[15px] leading-[21px] text-card-foreground">{at ? appointmentLabel(at) : booking.appointment_label || "Time to be set"}</Text>
      {serviceParts(booking.service_name).addOns.length ? <Text className="text-[13px] leading-[18px] text-muted-foreground">With {serviceParts(booking.service_name).addOns.join(", ")}</Text> : null}
      {booking.estimated_total !== null ? <Fact label="Estimated total" value={usd(booking.estimated_total)} /> : null}
      {upcoming ? <Fact label="Deposit" value={usd(booking.deposit_amount)} /> : null}
      {asked ? <Text className="text-[13px] leading-[18px] text-muted-foreground">You asked Faith: {asked}</Text> : null}
      {asking ? (
        <View className="gap-stack">
          <Field label="What would you like changed?" value={note} onChangeText={setNote} multiline className="min-h-[72px]" textAlignVertical="top" maxLength={500} />
          <Problem>{problem}</Problem>
          <View className="flex-row gap-stack">
            <Button onPress={send}>Send to Faith</Button>
            <Button variant="ghost" onPress={() => setAsking(false)}>
              Cancel
            </Button>
          </View>
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-stack">
          {upcoming ? (
            <Button variant="tinted" onPress={() => setAsking(true)}>
              Ask to change
            </Button>
          ) : null}
          <Button variant={upcoming ? "ghost" : "tinted"} onPress={onRebook}>
            Book again
          </Button>
        </View>
      )}
    </Panel>
  );
}

export default function AccountScreen() {
  const insets = useSafeAreaInsets();
  const auth = useAuth();
  const studio = useStudio();
  const toast = useToast();
  const userId = auth.session?.user.id;
  const bookings = useLoad(async () => (userId ? readMyBookings(userId) : []), [userId]);
  const profile = useLoad(async () => (userId ? readMyProfile(userId) : null), [userId]);
  const myPhotos = useLoad(async () => {
    if (!userId) return [];
    const rows = await readMyClientPhotos(userId);
    return Promise.all(rows.map(async (r) => ({ ...r, signedUrl: await clientPhotoSignedUrl(r.storage_path).catch(() => "") })));
  }, [userId]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoProblem, setPhotoProblem] = useState<string | undefined>();
  async function pickAndUploadPhoto() {
    if (!userId) return;
    setPhotoProblem(undefined);
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 });
    if (res.canceled || !res.assets?.[0]) return;
    const asset = res.assets[0];
    setUploadingPhoto(true);
    try {
      await uploadClientPhoto({ userId, uri: asset.uri, contentType: asset.mimeType ?? "image/jpeg" });
      toast.show({ message: "Photo uploaded for Faith", symbol: "checkmark.circle" });
      myPhotos.reload();
    } catch { setPhotoProblem("Photo could not be uploaded. Check your connection and try again."); }
    finally { setUploadingPhoto(false); }
  }

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [preferred, setPreferred] = useState<Preferred>("retwist");
  const [emailUpdates, setEmailUpdates] = useState(true);
  const [smsUpdates, setSmsUpdates] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  useEffect(() => {
    const p = profile.data;
    if (!p) return;
    setName(p.full_name);
    setPhone(p.phone);
    setPreferred(PREFERRED.find((k) => k === p.preferred_service) ?? "retwist");
    setEmailUpdates(p.email_updates_opt_in);
    setSmsUpdates(p.sms_updates_opt_in);
  }, [profile.data]);

  if (!auth.loading && !auth.session) return <Redirect href="/sign-in" />;

  /** Opens booking on the same service again. */
  function rebook(booking: Booking) {
    const name = serviceParts(booking.service_name).service.split(" · ")[0];
    const match = studio.services.find((s) => s.name === name);
    router.push({ pathname: "/book", params: /mobile address:/i.test(booking.notes) ? { location: "mobile", ...(match ? { service: match.key } : {}) } : match ? { service: match.key } : {} });
  }

  async function save() {
    if (!userId) return;
    setSaving(true);
    setProblem(undefined);
    try {
      await saveMyProfile({
        user_id: userId,
        full_name: name.trim().slice(0, 160),
        phone: phone.trim().slice(0, 40),
        preferred_service: preferred,
        email_updates_opt_in: emailUpdates,
        sms_updates_opt_in: smsUpdates,
        sms_consent_at: smsUpdates ? (profile.data?.sms_consent_at ?? new Date().toISOString()) : null,
      });
      toast.show({ message: "Your details are saved", symbol: "checkmark.circle" });
    } catch {
      setProblem("Your details could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  const mine = (bookings.data ?? []).filter((b) => !isBlock(b));
  const { upcoming, past } = splitByTime(mine, Date.now());

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <TopBar back />
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingBottom: insets.bottom + 32, gap: 32 }]}>
        <ScreenTitle detail={auth.email}>My Locs & Bookings</ScreenTitle>

        <Group title="Upcoming">
          {bookings.loading ? (
            <Loading rows={2} />
          ) : bookings.failed ? (
            <LoadFailed what="Your appointments" onRetry={bookings.reload} />
          ) : upcoming.length ? (
            upcoming.map((b) => <Appointment key={b.id} booking={b} upcoming onRebook={() => rebook(b)} />)
          ) : (
            <View className="gap-item">
              <Nothing>Nothing booked yet. Your next appointment will show here.</Nothing>
              <PillButton label="Book with Faith" onPress={() => router.push("/book")} />
            </View>
          )}
        </Group>

        {past.length ? (
          <Group title="Past visits">
            {past.map((b) => (
              <Appointment key={b.id} booking={b} upcoming={false} onRebook={() => rebook(b)} />
            ))}
          </Group>
        ) : null}

        <Group title="My Loc Photos">
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Upload reference or current loc photos for consultations and reattachments. Only you and Faith can see these.</Text>
          {myPhotos.loading ? <Loading rows={1} /> : myPhotos.data?.length ? (
            <View className="flex-row flex-wrap gap-item">{myPhotos.data.map((p) => (<View key={p.id} className="w-[100px] gap-inline">{p.signedUrl ? <Image source={{ uri: p.signedUrl }} style={{ width: 100, height: 100 }} className="rounded-card" contentFit="cover" /> : null}</View>))}</View>
          ) : <Nothing>No photos uploaded yet.</Nothing>}
          <Problem>{photoProblem}</Problem>
          <PillButton quiet label={uploadingPhoto ? "Uploading…" : "Upload loc photo"} disabled={uploadingPhoto} onPress={pickAndUploadPhoto} />
        </Group>

        <Group title="Your details">
          {profile.failed ? <LoadFailed what="Your details" onRetry={profile.reload} /> : null}
          <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
          <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" />
          <View className="gap-stack">
            <Text className="font-body-medium text-[13px] leading-[18px] text-muted-foreground">Service you book most</Text>
            <Chips label="Service you book most" options={PREFERRED.map((k) => ({ value: k, label: studio.menu.find((m) => m.key === k)?.name ?? k }))} value={preferred} onChange={setPreferred} />
          </View>
          <View>
            <Toggle label="Email me about my appointments" value={emailUpdates} onChange={setEmailUpdates} />
            <Toggle label="Text me about my appointments" detail="Message and data rates may apply." value={smsUpdates} onChange={setSmsUpdates} />
          </View>
          <Problem>{problem}</Problem>
          <PillButton label={saving ? "Saving…" : "Save my details"} disabled={saving} onPress={save} />
        </Group>

        <PillButton
          quiet
          label="Sign out"
          onPress={() => {
            auth.signOut().catch(() => undefined);
            router.dismissTo("/");
          }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
