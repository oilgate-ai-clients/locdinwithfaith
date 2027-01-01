import * as ImagePicker from "expo-image-picker";
import { Image } from "expo-image";
import { Redirect, router } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Fact, Field, Group, LoadFailed, Loading, Nothing, Panel, Problem, Tag, usd } from "@/components/admin";
import { openLink, PillButton } from "@/components/brand";
import { SegmentedControl, Toggle } from "@/components/native";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { clientPhotoSignedUrl, dialNumber, readMyBookings, readMyClientPhotos, readMyProfile, requestChange, saveMyProfile, uploadClientPhoto } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { appointmentLabel } from "@/lib/availability";
import { type Booking, canTipOrReview as completedVisit, isBlock, serviceParts, splitByTime, startOf, stateLabel, stateOf, visitKind } from "@/lib/bookings";
import { readable } from "@/lib/layout";
import { useStudio } from "@/lib/studio-context";
import { type ThemeMode, useThemePreference } from "@/lib/theme";
import { useLoad } from "@/lib/use-load";

function Appointment({ booking, upcoming, awaiting = false, onRebook, studioPhone }: { booking: Booking; upcoming: boolean; awaiting?: boolean; onRebook: () => void; studioPhone: string }) {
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

  const dial = dialNumber(studioPhone);
  const tipSms = dial ? `sms:${dial}?body=${encodeURIComponent("Hey Faith! Loved my locs today — I'd love to leave a quick review or tip!")}` : "";
  // Only a visit Faith marked completed gets the tip & review prompt. A date in the past is not proof the visit happened.
  const canTipOrReview = completedVisit(booking) && Boolean(tipSms);
  // Rescheduling stays open for anything not yet final, including a visit whose time passed without a final status.
  const canAskToChange = upcoming || awaiting;
  const state = stateOf(booking);

  return (
    <Panel className="gap-stack py-inset">
      <View className="flex-row items-start justify-between gap-item">
        <Text className="flex-1 font-body-semibold text-[17px] leading-[22px] text-card-foreground">{serviceParts(booking.service_name).service}</Text>
        {upcoming ? (
          <Tag strong={state === "confirmed"} label={stateLabel[state]} />
        ) : awaiting ? (
          <Tag label={state === "confirmed" ? "Confirmed · awaiting completion" : stateLabel[state]} />
        ) : (
          <Tag label={stateLabel[state]} />
        )}
      </View>
      <Text className="text-[15px] leading-[21px] text-card-foreground">{at ? appointmentLabel(at) : booking.appointment_label || "Time to be set"}</Text>
      {serviceParts(booking.service_name).addOns.length ? <Text className="text-[13px] leading-[18px] text-muted-foreground">With {serviceParts(booking.service_name).addOns.join(", ")}</Text> : null}
      {booking.estimated_total !== null ? <Fact label="Estimated total" value={usd(booking.estimated_total)} /> : null}
      {upcoming || awaiting ? <Fact label="Deposit" value={usd(booking.deposit_amount)} /> : null}
      {awaiting ? (
        <Text className="text-[13px] leading-[18px] text-muted-foreground">
          This appointment time has passed, but Faith has not marked it completed yet. Text her if anything needs to change.
        </Text>
      ) : null}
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
          {canAskToChange ? (
            <Button variant="tinted" onPress={() => setAsking(true)}>
              Ask to change
            </Button>
          ) : canTipOrReview ? (
            <Button variant="tinted" onPress={() => openLink(tipSms)}>
              Tip &amp; Review Faith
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
  const { mode: themeMode, setMode: setThemeMode } = useThemePreference();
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
      await uploadClientPhoto({ userId, userEmail: auth.email, uri: asset.uri, contentType: asset.mimeType ?? "image/jpeg" });
      toast.show({ message: "Photo uploaded for Faith", symbol: "checkmark.circle" });
      myPhotos.reload();
    } catch {
      setPhotoProblem("Photo could not be uploaded. Check your connection and try again.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [emailUpdates, setEmailUpdates] = useState(true);
  const [smsUpdates, setSmsUpdates] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const [settingsProblem, setSettingsProblem] = useState<string | undefined>();
  const [invalidField, setInvalidField] = useState<"name" | "phone" | undefined>();

  // Prefill from profile AND fallback to most recent booking so clients aren't re-asked what's already on file.
  useEffect(() => {
    const p = profile.data;
    const latestBooking = (bookings.data ?? []).find((b) => !isBlock(b) && (b.client_name || b.client_phone));
    setName((prev) => p?.full_name || prev || latestBooking?.client_name || "");
    setPhone((prev) => p?.phone || prev || latestBooking?.client_phone || "");
    if (p) {
      setEmailUpdates(p.email_updates_opt_in);
      setSmsUpdates(p.sms_updates_opt_in);
    }
  }, [profile.data, bookings.data]);

  if (auth.loading) {
    return (
      <View className="flex-1 bg-background">
        <TopBar back />
        <View style={[readable, { paddingHorizontal: 20, paddingTop: 16 }]}>
          <Loading rows={2} />
        </View>
      </View>
    );
  }
  if (!auth.session) return <Redirect href="/sign-in" />;

  function rebook(booking: Booking) {
    const svcName = serviceParts(booking.service_name).service.split(" · ")[0];
    const match = studio.services.find((s) => s.name === svcName);
    router.push({
      pathname: "/book",
      // Rebooking repeats the past visit's own location (and service, when it is still on the menu); /book no longer
      // assumes Studio for a link that doesn't say so.
      params: { location: visitKind(booking), ...(match ? { service: match.key } : {}) },
    });
  }

  async function save(overrides?: { emailUpdates?: boolean; smsUpdates?: boolean }) {
    if (!userId || profile.loading) return;
    if (!overrides) {
      if (!name.trim()) {
        setInvalidField("name");
        setProblem("Enter your full name.");
        return;
      }
      if (phone.replace(/\D/g, "").length < 10) {
        setInvalidField("phone");
        setProblem("Enter a phone number with at least 10 digits.");
        return;
      }
    }
    setInvalidField(undefined);
    setSaving(true);
    if (overrides) {
      setSettingsProblem(undefined);
    } else {
      setProblem(undefined);
    }
    const prevEmail = emailUpdates;
    const prevSms = smsUpdates;
    const nextEmail = overrides?.emailUpdates ?? emailUpdates;
    const nextSms = overrides?.smsUpdates ?? smsUpdates;
    const smsJustTurnedOn = nextSms && !profile.data?.sms_updates_opt_in;
    try {
      await saveMyProfile({
        user_id: userId,
        full_name: name.trim().slice(0, 160),
        phone: phone.trim().slice(0, 40),
        preferred_service: profile.data?.preferred_service ?? "",
        email_updates_opt_in: nextEmail,
        sms_updates_opt_in: nextSms,
        sms_consent_at: nextSms ? (smsJustTurnedOn ? new Date().toISOString() : (profile.data?.sms_consent_at ?? new Date().toISOString())) : null,
      });
      setSettingsProblem(undefined);
      setEditingDetails(false);
      toast.show({ message: "Your settings are saved", symbol: "checkmark.circle" });
    } catch {
      setEmailUpdates(prevEmail);
      setSmsUpdates(prevSms);
      if (overrides) {
        setSettingsProblem("Your notification settings could not be saved. Check your connection and try again.");
      } else {
        setProblem("Your details could not be saved. Check your connection and try again.");
      }
    } finally {
      setSaving(false);
    }
  }

  const mine = (bookings.data ?? []).filter((b) => !isBlock(b));
  const { upcoming, awaiting, past } = splitByTime(mine, Date.now());
  const displayName = name.trim() || auth.email.split("@")[0] || "My Account";
  const hasKnownContact = Boolean(name.trim() && phone.trim());

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <TopBar back />
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 20 }]}>
        <View className="gap-inline">
          <Text accessibilityRole="header" className="font-display-italic text-[38px] leading-[42px] text-foreground">
            {displayName}
          </Text>
          <Text className="text-[14px] leading-[19px] text-muted-foreground">{auth.email}</Text>
        </View>

        <Group title="Upcoming">
          {bookings.loading ? (
            <Loading rows={2} />
          ) : bookings.failed ? (
            <LoadFailed what="Your appointments" onRetry={bookings.reload} />
          ) : upcoming.length ? (
            upcoming.map((b) => <Appointment key={b.id} booking={b} upcoming studioPhone={studio.business.phone} onRebook={() => rebook(b)} />)
          ) : (
            <View className="gap-item">
              <Nothing>Nothing booked yet. Your next appointment will show here.</Nothing>
              <PillButton label="Book with Faith" onPress={() => router.push("/book")} />
            </View>
          )}
        </Group>

        {awaiting.length ? (
          <Group title="Awaiting completion">
            {awaiting.map((b) => (
              <Appointment key={b.id} booking={b} upcoming={false} awaiting studioPhone={studio.business.phone} onRebook={() => rebook(b)} />
            ))}
          </Group>
        ) : null}

        {past.length ? (
          <Group title="Past visits">
            {past.map((b) => (
              <Appointment key={b.id} booking={b} upcoming={false} studioPhone={studio.business.phone} onRebook={() => rebook(b)} />
            ))}
          </Group>
        ) : null}

        <Group title="My Loc Photos">
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            Upload reference or current loc photos for consultations and reattachments. Only you and Faith can see these.
          </Text>
          {myPhotos.loading ? (
            <Loading rows={1} />
          ) : myPhotos.failed ? (
            <LoadFailed what="Your photos" onRetry={myPhotos.reload} />
          ) : myPhotos.data?.length ? (
            <View className="flex-row flex-wrap gap-item">
              {myPhotos.data.map((p) => (
                <View key={p.id} className="w-[100px] gap-inline">
                  {p.signedUrl ? <Image source={{ uri: p.signedUrl }} accessibilityLabel="Uploaded loc photo" style={{ width: 100, height: 100 }} className="rounded-card" contentFit="cover" /> : null}
                </View>
              ))}
            </View>
          ) : (
            <Nothing>No photos uploaded yet.</Nothing>
          )}
          <Problem>{photoProblem}</Problem>
          <PillButton quiet label={uploadingPhoto ? "Uploading…" : "Upload loc photo"} disabled={uploadingPhoto} onPress={pickAndUploadPhoto} />
        </Group>

        <Group title="Your details" action={hasKnownContact ? { label: editingDetails ? "Done" : "Edit", onPress: () => setEditingDetails((v) => !v) } : undefined}>
          {profile.failed ? <LoadFailed what="Your details" onRetry={profile.reload} /> : null}
          {hasKnownContact && !editingDetails ? (
            <Panel>
              <Fact label="Full name" value={name.trim()} />
              <Fact label="Email" value={auth.email} />
              <Fact label="Phone" value={phone.trim()} />
            </Panel>
          ) : (
            <View className="gap-item">
              <Field
                label="Full name"
                aria-invalid={invalidField === "name"}
                value={name}
                onChangeText={(next) => {
                  setName(next);
                  if (invalidField === "name") setInvalidField(undefined);
                }}
                autoComplete="name"
                textContentType="name"
                className={invalidField === "name" ? "border-primary" : undefined}
              />
              <Field label="Email" value={auth.email} editable={false} accessibilityLabel="Email address" className="opacity-70" />
              <Field
                label="Phone"
                aria-invalid={invalidField === "phone"}
                value={phone}
                onChangeText={(next) => {
                  setPhone(next);
                  if (invalidField === "phone") setInvalidField(undefined);
                }}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                className={invalidField === "phone" ? "border-primary" : undefined}
              />
              <Problem>{problem}</Problem>
              <PillButton label={saving ? "Saving…" : "Save my details"} disabled={saving} onPress={() => save()} />
            </View>
          )}
        </Group>

        <Group title="Settings">
          <Panel className="gap-item py-item">
            <View className="gap-stack">
              <Text className="font-body-semibold text-[15px] text-card-foreground">Appearance</Text>
              <Text className="text-[12px] text-muted-foreground">Follows your device automatically, or pick Light / Dark.</Text>
              <SegmentedControl<ThemeMode>
                value={themeMode}
                onChange={setThemeMode}
                options={[
                  { label: "Auto", value: "system" },
                  { label: "Light", value: "light" },
                  { label: "Dark", value: "dark" },
                ]}
              />
            </View>
            <View>
              <Toggle
                label="Email me about my appointments"
                value={emailUpdates}
                onChange={(v) => {
                  setEmailUpdates(v);
                  save({ emailUpdates: v });
                }}
              />
              <Toggle
                label="Text me about my appointments"
                detail="Message and data rates may apply."
                value={smsUpdates}
                onChange={(v) => {
                  setSmsUpdates(v);
                  save({ smsUpdates: v });
                }}
              />
            </View>
            <Problem>{settingsProblem}</Problem>
          </Panel>
        </Group>

        <PillButton
          quiet
          label="Sign Out"
          onPress={() => {
            auth.signOut().catch(() => undefined);
            router.replace("/sign-in");
          }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
