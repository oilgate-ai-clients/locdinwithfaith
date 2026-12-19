import { randomUUID } from "expo-crypto";
import { useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, Field, Group, LoadFailed, Loading, Nothing, Problem } from "@/components/admin";
import { BookingRowCard } from "@/components/admin-booking";
import { PillButton } from "@/components/brand";
import { DayStrip, TimeChips } from "@/components/slot-picker";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { createBlock, plainError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { appointmentLabel, dayParts, phoenixDayKey, phoenixInstant, slotsForDay } from "@/lib/availability";
import { startOf, stateOf } from "@/lib/bookings";
import { readable } from "@/lib/layout";
import { clockLabel } from "@/lib/studio";
import { useStudio } from "@/lib/studio-context";

const LENGTHS = [
  { label: "30 min", value: "30" },
  { label: "1 hr", value: "60" },
  { label: "2 hr", value: "120" },
  { label: "4 hr", value: "240" },
  { label: "8 hr", value: "480" },
];

export default function CalendarScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const auth = useAuth();
  const studio = useStudio();
  const toast = useToast();
  const now = useMemo(() => Date.now(), []);
  const today = phoenixDayKey(now);
  // A week back, to close out recent visits, through the next 90 days.
  const days = useMemo(() => Array.from({ length: 98 }, (_, i) => phoenixDayKey(phoenixInstant(today, 720) + (i - 7) * 86_400_000)), [today]);
  const [day, setDay] = useState(today);
  const [blocking, setBlocking] = useState(false);
  const [length, setLength] = useState("60");
  const [minute, setMinute] = useState<number | undefined>();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);

  const onDay = admin.bookings
    .filter((b) => {
      const at = startOf(b);
      return at !== undefined && phoenixDayKey(at) === day && stateOf(b, admin.outcomes) !== "cancelled";
    })
    .sort((a, b) => (startOf(a) ?? 0) - (startOf(b) ?? 0));
  const counts = useMemo(() => {
    const set = new Set<string>();
    for (const b of admin.bookings) {
      const at = startOf(b);
      if (at !== undefined && stateOf(b, admin.outcomes) !== "cancelled") set.add(phoenixDayKey(at));
    }
    return set;
  }, [admin.bookings, admin.outcomes]);
  const busy = admin.bookings.filter((b) => b.status === "confirmed" && startOf(b) !== undefined).map((b) => ({ start: startOf(b) ?? 0, end: (startOf(b) ?? 0) + b.duration_minutes * 60_000 }));
  const hours = studio.week[new Date(`${day}T00:00:00Z`).getUTCDay()];
  const starts = slotsForDay(day, Number(length), Date.now(), busy, { noticeHours: 0, windowDays: 120 }, studio.week);
  const p = dayParts(day);

  async function block() {
    if (minute === undefined) return setProblem("Pick when the block starts.");
    setSaving(true);
    setProblem(undefined);
    const start = phoenixInstant(day, minute);
    try {
      await createBlock({ id: randomUUID(), adminEmail: auth.email, start, label: appointmentLabel(start), minutes: Number(length), reason: reason.trim() });
      admin.reload();
      setBlocking(false);
      setMinute(undefined);
      setReason("");
      toast.show({ message: "Time blocked off", symbol: "checkmark.circle" });
    } catch (error) {
      setProblem(plainError(error, "The time could not be blocked. Check your connection and try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[readable, { paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 32 }]}>
        <View style={{ paddingLeft: 20 }}>
          <DayStrip days={days} value={day} onChange={(d) => { setDay(d); setMinute(undefined); }} dim={(d) => !counts.has(d)} />
        </View>
        <View className="gap-group px-margin">
          <Group title={`${p.weekday}, ${p.month} ${p.day}`}>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">{hours ? `Open ${clockLabel(hours.open)} – ${clockLabel(hours.close)}, Phoenix time` : "Closed this day"}</Text>
            {admin.loading ? (
              <Loading rows={3} />
            ) : admin.failed ? (
              <LoadFailed what="The calendar" onRetry={admin.reload} />
            ) : onDay.length ? (
              onDay.map((b) => <BookingRowCard key={b.id} booking={b} outcomes={admin.outcomes} timeOnly />)
            ) : (
              <Nothing>Nothing on the calendar this day.</Nothing>
            )}
          </Group>

          <Group title="Block off time" action={blocking ? { label: "Close", onPress: () => setBlocking(false) } : { label: "Add", onPress: () => setBlocking(true) }}>
            {blocking ? (
              <View className="gap-item">
                <Chips label="How long" options={LENGTHS} value={length} onChange={(v) => { setLength(v); setMinute(undefined); }} />
                {starts.length ? <TimeChips slots={starts} value={minute} onChange={setMinute} /> : <Nothing>{hours ? "No stretch this long is free inside studio hours on this day." : "The studio is closed this day, so no clients can book it."}</Nothing>}
                <Field label="Reason (only you see this)" value={reason} onChangeText={setReason} maxLength={200} />
                <Problem>{problem}</Problem>
                <PillButton label={saving ? "Blocking…" : "Block this time"} disabled={saving || minute === undefined} onPress={block} />
              </View>
            ) : (
              <Nothing>Blocked time is taken out of the start times clients can pick.</Nothing>
            )}
          </Group>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
