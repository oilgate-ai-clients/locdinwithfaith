import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Group, LoadFailed, Loading, Nothing, percent, StatGrid, usd } from "@/components/admin";
import { BookingRowCard } from "@/components/admin-booking";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { plainError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { type Booking, isBlock, overview } from "@/lib/bookings";
import { readable } from "@/lib/layout";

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
  const now = Date.now();
  const o = overview(admin.bookings, admin.outcomes, now);

  async function approve(b: Booking) {
    try {
      await admin.patchBooking(b.id, { status: "confirmed", confirmed_by: auth.email, confirmed_at: new Date().toISOString() });
      toast.show({ message: `${b.client_name || "Booking"} confirmed`, symbol: "checkmark.circle" });
    } catch (error) {
      toast.show({ message: plainError(error, "The booking could not be confirmed. Try again."), symbol: "exclamationmark.triangle" });
    }
  }

  async function decline(b: Booking) {
    try {
      await admin.setOutcome(b.id, "cancelled");
      toast.show({ message: `${b.client_name || "Request"} declined`, action: { label: "Undo", onPress: () => admin.setOutcome(b.id, undefined).catch(() => undefined) } });
    } catch {
      toast.show({ message: "The request could not be declined. Try again.", symbol: "exclamationmark.triangle" });
    }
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
    <ScrollView className="flex-1 bg-background" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 32 }]}>
      {admin.loading ? (
        <Loading rows={6} />
      ) : admin.failed ? (
        <LoadFailed what="The studio's bookings" onRetry={admin.reload} />
      ) : (
        <>
          <View className="gap-item">
            <StatGrid
              stats={[
                { label: "Today's bookings", value: String(o.today.length) },
                { label: "Pending requests", value: String(o.pending.length) },
                { label: "Revenue this week", value: usd(o.weekRevenue) },
                { label: "Revenue this month", value: usd(o.monthRevenue) },
                { label: "Deposits collected", value: usd(o.depositsCollected) },
                { label: "Balances due", value: usd(o.balancesDue) },
              ]}
            />
            <Text className="text-[13px] leading-[18px] text-muted-foreground">Repeat client rate {percent(o.repeatRate)}</Text>
          </View>

          <Group title="Today" action={{ label: "Calendar", onPress: () => router.replace("/admin/calendar") }}>
            {o.today.length ? o.today.map((b) => <BookingRowCard key={b.id} booking={b} outcomes={admin.outcomes} timeOnly />) : <Nothing>No appointments today, Phoenix time.</Nothing>}
          </Group>

          <Group title="Pending requests">
            {o.pending.length ? (
              o.pending.map((b) => (
                <View key={b.id} className="gap-stack">
                  <BookingRowCard booking={b} outcomes={admin.outcomes} />
                  <View className="flex-row flex-wrap gap-stack">
                    <Button onPress={() => approve(b)}>Approve</Button>
                    <Button variant="tinted" onPress={() => router.push({ pathname: "/admin/booking", params: { id: b.id, reschedule: "1" } })}>
                      Reschedule
                    </Button>
                    <Button variant="ghost" onPress={() => decline(b)}>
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
                <View key={a.key} className="gap-inline">
                  <Text className="text-[15px] leading-[21px] text-foreground">{a.text}</Text>
                  <Text className="text-[13px] leading-[18px] text-muted-foreground">{ago(a.at, now)}</Text>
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
