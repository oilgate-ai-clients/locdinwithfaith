import { useLocalSearchParams, router } from "expo-router";
import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Fact, Group, LoadFailed, Loading, Nothing, Panel, Problem, Tag, usd } from "@/components/admin";
import { openLink, PillButton } from "@/components/brand";
import { DayStrip, TimeChips } from "@/components/slot-picker";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { dialNumber, plainError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { appointmentLabel, bookingDays, phoenixInstant, slotsForDay } from "@/lib/availability";
import { balanceOf, clientNote, depositOf, depositPaid, isBlock, mobileAddress, type Outcome, paymentChoiceOf, serviceParts, startOf, stateLabel, stateOf, totalOf, travelFeeOf, visitKind } from "@/lib/bookings";
import { readable } from "@/lib/layout";
import { durationLabel } from "@/lib/pricing";
import { useStudio } from "@/lib/studio-context";

export default function BookingScreen() {
  const params = useLocalSearchParams<{ id: string; reschedule?: string }>();
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const auth = useAuth();
  const studio = useStudio();
  const toast = useToast();
  const booking = admin.bookings.find((b) => b.id === params.id);
  const [moving, setMoving] = useState(params.reschedule === "1");
  const [day, setDay] = useState<string | undefined>();
  const [minute, setMinute] = useState<number | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [working, setWorking] = useState(false);
  const now = useMemo(() => Date.now(), []);

  // Every other confirmed entry holds its time; this booking's own slot stays free to move within.
  const busy = useMemo(
    () => admin.bookings.filter((b) => b.id !== params.id && b.status === "confirmed" && startOf(b) !== undefined).map((b) => ({ start: startOf(b) ?? 0, end: (startOf(b) ?? 0) + b.duration_minutes * 60_000 })),
    [admin.bookings, params.id],
  );
  const days = useMemo(() => bookingDays(now, 120), [now]);

  if (admin.loading) return <View style={readable} className="p-margin"><Loading /></View>;
  if (admin.failed) return <View style={readable} className="p-margin"><LoadFailed what="This booking" onRetry={admin.reload} /></View>;
  if (!booking) return <View style={readable} className="p-margin"><Nothing>This booking is no longer on the calendar.</Nothing></View>;

  const state = stateOf(booking, admin.outcomes);
  const at = startOf(booking);
  const block = isBlock(booking);
  const parts = serviceParts(booking.service_name);
  const mobile = visitKind(booking) === "mobile";
  const slots = day ? slotsForDay(day, booking.duration_minutes, now, busy, { noticeHours: 0, windowDays: 120 }, studio.week) : [];
  const note = clientNote(booking);

  async function run(action: () => Promise<void>, done: string) {
    setWorking(true);
    setProblem(undefined);
    try {
      await action();
      toast.show({ message: done, symbol: "checkmark.circle" });
    } catch (error) {
      setProblem(plainError(error));
    } finally {
      setWorking(false);
    }
  }

  const confirm = () =>
    run(async () => {
      if (admin.outcomes[booking.id]) await admin.setOutcome(booking.id, undefined);
      const paidAmount = paymentChoiceOf(booking) === "full" ? totalOf(booking) : Number(booking.deposit_amount);
      await admin.patchBooking(booking.id, {
        status: "confirmed",
        confirmed_by: auth.email,
        confirmed_at: new Date().toISOString(),
        amount_paid: paidAmount,
      });
    }, "Booking confirmed");

  const close = (outcome: Outcome) =>
    run(async () => {
      await admin.setOutcome(booking.id, outcome);
      // A cancelled visit that is still ahead frees its calendar slot and stays cancelled.
      if (outcome === "cancelled" && booking.status === "confirmed" && at !== undefined && at > Date.now()) {
        await admin.patchBooking(booking.id, { status: "cancelled", confirmed_by: null, confirmed_at: null });
      }
    }, `Marked ${stateLabel[outcome].toLowerCase()}`);

  const reopen = () => run(() => admin.setOutcome(booking.id, undefined), "Booking reopened");

  const move = () => {
    if (!day || minute === undefined) return setProblem("Pick a day and a start time.");
    const start = phoenixInstant(day, minute);
    return run(async () => {
      await admin.patchBooking(booking.id, { appointment_time: new Date(start).toISOString(), appointment_label: appointmentLabel(start) });
      setMoving(false);
    }, "Appointment moved");
  };

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 32 }]}>
      <View className="gap-stack">
        <Text accessibilityRole="header" className="font-display-italic text-[34px] leading-[40px] text-foreground">
          {block ? "Blocked time" : booking.client_name || booking.client_email}
        </Text>
        {block ? null : <Tag strong={state === "confirmed"} label={stateLabel[state]} />}
        <Text className="text-[17px] leading-[22px] text-foreground">{at !== undefined ? appointmentLabel(at) : booking.appointment_label || "Time to be set"}</Text>
      </View>

      <Panel>
        {block ? null : <Fact label="Service" value={parts.service} />}
        {parts.addOns.length ? <Fact label="Add-ons" value={parts.addOns.join(", ")} /> : null}
        <Fact label="Time reserved" value={durationLabel(booking.duration_minutes)} />
        {block ? (
          booking.notes ? <Fact label="Reason" value={booking.notes} /> : null
        ) : (
          <>
            <Fact label="Where" value={mobile ? "Mobile visit" : "Studio"} />
            {mobile ? <Fact label="Address" value={mobileAddress(booking) ?? "Not given"} /> : null}
            {mobile ? <Fact label="Travel fee" value={travelFeeOf(booking) !== undefined ? usd(travelFeeOf(booking) ?? 0) : "Not quoted"} /> : null}
            <Fact label="Estimated total" value={usd(totalOf(booking))} />
            <Fact label="Payment mode" value={paymentChoiceOf(booking) === "full" ? "Pay in full" : "Deposit"} />
            <Fact
              label={paymentChoiceOf(booking) === "full" ? "Paid in full" : "Deposit"}
              value={`${usd(depositPaid(booking) ? depositOf(booking) : paymentChoiceOf(booking) === "full" ? totalOf(booking) : booking.deposit_amount)} · ${depositPaid(booking) ? "received" : "not received"}`}
            />
            <Fact label="Balance due" value={usd(balanceOf(booking, state))} />
            {note ? <Fact label="Client's note" value={note} /> : null}
            {booking.client_change_request ? <Fact label="Asked to change" value={booking.client_change_request} /> : null}
          </>
        )}
      </Panel>

      {block ? (
        <PillButton quiet label="Remove this block" disabled={working} onPress={() => run(async () => { await admin.removeBooking(booking.id); router.back(); }, "Block removed")} />
      ) : (
        <>
          <Group title="Status">
            <View className="flex-row flex-wrap gap-stack">
              {state === "pending" ? <Button disabled={working} onPress={confirm}>Confirm</Button> : null}
              {state === "confirmed" ? <Button disabled={working} onPress={() => close("completed")}>Completed</Button> : null}
              {state === "confirmed" ? <Button variant="tinted" disabled={working} onPress={() => close("no_show")}>No-show</Button> : null}
              {state === "pending" || state === "confirmed" ? <Button variant="tinted" disabled={working} onPress={() => close("cancelled")}>{state === "pending" ? "Decline" : "Cancel"}</Button> : null}
              {state === "completed" || state === "cancelled" || state === "no_show" ? <Button variant="tinted" disabled={working} onPress={reopen}>Reopen</Button> : null}
            </View>
            <Problem>{problem}</Problem>
          </Group>

          <Group title="Reschedule" action={moving ? { label: "Close", onPress: () => setMoving(false) } : { label: "Change time", onPress: () => setMoving(true) }}>
            {moving ? (
              <View className="gap-item">
                <DayStrip days={days} value={day} onChange={(d) => { setDay(d); setMinute(undefined); }} />
                {day ? slots.length ? <TimeChips slots={slots} value={minute} onChange={setMinute} /> : <Nothing>No start time on this day fits the full service inside studio hours.</Nothing> : <Nothing>Pick a day to see the start times that fit.</Nothing>}
                <PillButton label="Move appointment" disabled={working || minute === undefined} onPress={move} />
              </View>
            ) : (
              <Nothing>{at !== undefined ? `Currently ${appointmentLabel(at)}, Phoenix time.` : "No time is set yet."}</Nothing>
            )}
          </Group>

          <Group title="Contact">
            <View className="flex-row flex-wrap gap-stack">
              {booking.client_phone ? <Button variant="tinted" onPress={() => openLink(`tel:${dialNumber(booking.client_phone)}`)}>Call</Button> : null}
              {booking.client_phone ? <Button variant="tinted" onPress={() => openLink(`sms:${dialNumber(booking.client_phone)}`)}>Text</Button> : null}
              <Button variant="tinted" onPress={() => openLink(`mailto:${booking.client_email}`)}>Email</Button>
              <Button variant="ghost" onPress={() => router.push({ pathname: "/admin/client", params: { key: booking.client_email.trim().toLowerCase() } })}>Client record</Button>
            </View>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">{[booking.client_phone, booking.client_email].filter(Boolean).join(" · ")}</Text>
          </Group>
        </>
      )}
    </ScrollView>
  );
}
