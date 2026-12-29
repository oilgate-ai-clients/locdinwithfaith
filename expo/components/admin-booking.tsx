import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Tag, usd } from "@/components/admin";
import { Text } from "@/components/ui/Text";
import { appointmentLabel, timeLabel, phoenixMinutes } from "@/lib/availability";
import { balanceOf, type Booking, depositOf, depositPaid, isBlock, type Outcomes, paymentChoiceOf, serviceParts, startOf, stateLabel, stateOf, totalOf, visitKind } from "@/lib/bookings";

/** One appointment as a row that opens its full record. `timeOnly` is for a list already under its day. */
export function BookingRowCard({ booking, outcomes, timeOnly = false }: { booking: Booking; outcomes: Outcomes; timeOnly?: boolean }) {
  const state = stateOf(booking, outcomes);
  const at = startOf(booking);
  const block = isBlock(booking);
  const when = at === undefined ? booking.appointment_label || "Time to be set" : timeOnly ? `${timeLabel(phoenixMinutes(at))} – ${timeLabel(phoenixMinutes(at + booking.duration_minutes * 60_000))}` : appointmentLabel(at);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${block ? "Blocked time" : booking.client_name}, ${when}, open`}
      onPress={() => router.push({ pathname: "/admin/booking", params: { id: booking.id } })}
      className="gap-inline rounded-card bg-card p-inset active:opacity-70"
    >
      <View className="flex-row items-start justify-between gap-item">
        <Text className="flex-1 font-body-semibold text-[17px] leading-[22px] text-card-foreground">{block ? "Blocked time" : booking.client_name || booking.client_email}</Text>
        {block ? null : <Tag strong={state === "confirmed"} label={stateLabel[state]} />}
      </View>
      <Text className="text-[15px] leading-[21px] text-card-foreground">{when}</Text>
      {block ? (
        booking.notes ? <Text className="text-[13px] leading-[18px] text-muted-foreground">{booking.notes}</Text> : null
      ) : (
        <>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            {serviceParts(booking.service_name).service} · {visitKind(booking) === "mobile" ? "Mobile visit" : "Studio"}
          </Text>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            {paymentChoiceOf(booking) === "full"
              ? `Paid in full ${usd(depositPaid(booking) ? depositOf(booking) : totalOf(booking))} ${depositPaid(booking) ? "received" : "not received"}`
              : `Deposit ${usd(depositPaid(booking) ? depositOf(booking) : booking.deposit_amount)} ${depositPaid(booking) ? "received" : "not received"}`}{" "}
            · Balance {usd(balanceOf(booking, state))}
          </Text>
        </>
      )}
    </Pressable>
  );
}
