import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Group, LoadFailed, Loading, Nothing, percent, StatGrid, usd } from "@/components/admin";
import { BookingRowCard } from "@/components/admin-booking";
import { openLink } from "@/components/brand";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { buildConfirmPatch } from "@/lib/admin-outcomes";
import { dialNumber, plainError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { type Booking, isBlock, type Outcome, overview, stateLabel, stateOf } from "@/lib/bookings";
import { useWideStyle } from "@/lib/layout";

function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} hr ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

export default function OverviewScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const auth = useAuth();
  const toast = useToast();
  const wide = useWideStyle(960);
  const now = Date.now();
  const o = overview(admin.bookings, admin.outcomes, now);

  async function approve(b: Booking) {
    try {
      await admin.patchBooking(b.id, buildConfirmPatch(b, auth.email));
      toast.show({ message: `${b.client_name || "Booking"} confirmed`, symbol: "checkmark.circle" });
    } catch (error) {
      toast.show({ message: plainError(error, "The booking could not be confirmed. Try again."), symbol: "exclamationmark.triangle" });
    }
  }

  async function markOutcome(b: Booking, outcome: Outcome) {
    const previousOutcome = admin.outcomes[b.id]?.outcome;
    const previousSnapshot = {
      status: b.status,
      confirmed_by: b.confirmed_by ?? null,
      confirmed_at: b.confirmed_at ?? null,
      amount_paid: b.amount_paid ?? 0,
    };
    try {
      await admin.setOutcome(b.id, outcome);
      toast.show({
        message: `${b.client_name || "Booking"} marked ${stateLabel[outcome].toLowerCase()}`,
        symbol: "checkmark.circle",
        action: {
          label: "Undo",
          onPress: () => {
            void admin.setOutcome(b.id, previousOutcome, previousSnapshot).catch((error) => {
              toast.show({
                message: plainError(error, "That change could not be undone. Try again."),
                symbol: "exclamationmark.triangle",
              });
            });
          },
        },
      });
    } catch (error) {
      toast.show({ message: plainError(error, "That status could not be saved. Try again."), symbol: "exclamationmark.triangle" });
    }
  }

  function callClient(phone: string) {
    const num = dialNumber(phone);
    if (!num) {
      toast.show({ message: "No phone number on file for this client", symbol: "exclamationmark.triangle" });
      return;
    }
    openLink(`tel:${num}`);
  }

  const activity = admin.bookings
    .filter((b) => !isBlock(b))
    .flatMap((b) => [
      { key: `${b.id}-new`, at: b.created_at, text: `${b.client_name || b.client_email} requested ${b.service_name}`, id: b.id },
      ...(b.confirmed_at ? [{ key: `${b.id}-ok`, at: b.confirmed_at, text: `${b.client_name || b.client_email} was confirmed`, id: b.id }] : []),
      ...(b.client_change_requested_at ? [{ key: `${b.id}-chg`, at: b.client_change_requested_at, text: `${b.client_name || b.client_email} asked for a change: ${b.client_change_request}`, id: b.id }] : []),
    ])
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 8);

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 24 }]}>
      {admin.loading ? (
        <Loading rows={6} />
      ) : admin.failed ? (
        <LoadFailed what="The studio's bookings" onRetry={admin.reload} />
      ) : (
        <>
          <StatGrid
            stats={[
              { label: "Today's bookings", value: String(o.today.length) },
              { label: "Pending requests", value: String(o.pending.length) },
              { label: "Booked this week", value: usd(o.weekBooked) },
              { label: "Booked this month", value: usd(o.monthBooked) },
              { label: "Deposits received", value: usd(o.depositsCollected) },
              { label: "Balances still owed", value: usd(o.balancesDue) },
              { label: "Repeat client rate", value: percent(o.repeatRate) },
              { label: "Completed visits", value: String(o.completedCount) },
            ]}
          />

          <Group title="Today" action={{ label: "Calendar", onPress: () => router.replace("/admin/calendar") }}>
            {o.today.length ? (
              o.today.map((b) => {
                const st = stateOf(b, admin.outcomes);
                return (
                  <View key={b.id} className="gap-stack">
                    <BookingRowCard booking={b} outcomes={admin.outcomes} timeOnly />
                    <View className="flex-row flex-wrap gap-stack">
                      {b.client_phone ? <Button variant="tinted" onPress={() => callClient(b.client_phone)}>Call</Button> : null}
                      {st !== "completed" ? <Button onPress={() => markOutcome(b, "completed")}>Completed</Button> : null}
                      {st !== "no_show" ? <Button variant="tinted" onPress={() => markOutcome(b, "no_show")}>No-show</Button> : null}
                      <Button variant="ghost" onPress={() => markOutcome(b, "cancelled")}>Cancel</Button>
                    </View>
                  </View>
                );
              })
            ) : (
              <Nothing>No appointments today, Phoenix time.</Nothing>
            )}
          </Group>

          <Group title="Pending requests">
            {o.pending.length ? (
              o.pending.map((b) => (
                <View key={b.id} className="gap-stack">
                  <BookingRowCard booking={b} outcomes={admin.outcomes} />
                  <View className="flex-row flex-wrap gap-stack">
                    <Button onPress={() => approve(b)}>Approve</Button>
                    {b.client_phone ? <Button variant="tinted" onPress={() => callClient(b.client_phone)}>Call</Button> : null}
                    <Button variant="tinted" onPress={() => router.push({ pathname: "/admin/booking", params: { id: b.id, reschedule: "1" } })}>
                      Reschedule
                    </Button>
                    <Button variant="ghost" onPress={() => markOutcome(b, "cancelled")}>
                      Decline
                    </Button>
                  </View>
                </View>
              ))
            ) : (
              <Nothing>No requests are waiting on you.</Nothing>
            )}
          </Group>

          <Group title="Recent activity">
            {activity.length ? (
              activity.map((a) => (
                <View key={a.key} className="gap-inline rounded-card bg-card px-inset py-item">
                  <Text className="text-[14px] leading-[20px] text-card-foreground">{a.text}</Text>
                  <Text className="text-[12px] leading-[16px] text-muted-foreground">{ago(a.at, now)}</Text>
                </View>
              ))
            ) : (
              <Nothing>Requests and confirmations will show here as they come in.</Nothing>
            )}
          </Group>
        </>
      )}
    </ScrollView>
  );
}
