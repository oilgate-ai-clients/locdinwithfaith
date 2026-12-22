import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Fact, Group, LoadFailed, Loading, Nothing, Panel, percent, StatGrid, usd } from "@/components/admin";
import { SegmentedControl } from "@/components/native";
import { SymbolIcon } from "@/components/symbol-icon";
import { Text } from "@/components/ui/Text";
import { useAdmin } from "@/lib/admin-context";
import { analytics, overview } from "@/lib/bookings";
import { useWideStyle } from "@/lib/layout";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";

type Period = "7" | "30" | "all";

function Ranked({ title, rows, empty }: { title: string; rows: { name: string; count: number }[]; empty: string }) {
  return (
    <Group title={title}>
      {rows.length ? (
        <Panel>
          {rows.map((r) => (
            <Fact key={r.name} label={r.name} value={String(r.count)} />
          ))}
        </Panel>
      ) : (
        <Nothing>{empty}</Nothing>
      )}
    </Group>
  );
}

export default function AnalyticsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const colors = useThemeColors();
  const wide = useWideStyle(960);
  const [period, setPeriod] = useState<Period>("30");
  const [timesExpanded, setTimesExpanded] = useState(false);

  const now = Date.now();
  const o = overview(admin.bookings, admin.outcomes, now);
  const a = analytics(admin.bookings, admin.outcomes, now, period === "all" ? undefined : Number(period));
  const maxDayCount = Math.max(1, ...a.busiestDays.map((d) => d.count));
  const visibleHours = timesExpanded ? a.busiestHours : a.busiestHours.slice(0, 3);

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 10, paddingBottom: insets.bottom + 32, gap: 20 }]}>
      <View style={{ maxWidth: 320 }}>
        <SegmentedControl
          value={period}
          onChange={setPeriod}
          options={[
            { label: "7d", value: "7" },
            { label: "30d", value: "30" },
            { label: "All time", value: "all" },
          ]}
        />
      </View>

      {admin.loading ? (
        <Loading rows={6} />
      ) : admin.failed ? (
        <LoadFailed what="The studio's bookings" onRetry={admin.reload} />
      ) : (
        <>
          <StatGrid
            stats={[
              { label: "Bookings", value: String(a.bookings) },
              { label: "Booked value", value: usd(a.booked) },
              { label: "Deposits received", value: usd(a.collected) },
              { label: "Balances still owed", value: usd(a.balanceDue) },
              { label: "Completed visits", value: String(a.completed) },
              { label: "Average booked visit", value: usd(a.averageBooked) },
              { label: "Repeat client rate", value: percent(a.repeatRate) },
              { label: "Cancelled / no-show", value: percent(a.lostRate) },
              { label: "Completed (all time)", value: String(o.completedCount) },
            ]}
          />

          <Group title="Studio snapshot">
            <Panel>
              <Fact label="Today's bookings" value={String(o.today.length)} />
              <Fact label="Pending requests" value={String(o.pending.length)} />
              <Fact label="Booked this week (by appointment date)" value={usd(o.weekBooked)} />
              <Fact label="Booked this month (by appointment date)" value={usd(o.monthBooked)} />
              <Fact label="Deposits received this week (by confirmation date)" value={usd(o.weekCollected)} />
              <Fact label="Deposits received this month (by confirmation date)" value={usd(o.monthCollected)} />
              {o.unrecordedBalances ? <Fact label="Balances on completed visits with no payment record" value={usd(o.unrecordedBalances)} /> : null}
              <Fact label="Studio visits (period)" value={String(a.studio)} />
              <Fact label="Mobile visits (period)" value={String(a.mobile)} />
              <Fact label={period === "all" ? "Total clients" : "New clients"} value={String(a.newClients)} />
              <Fact label="Returning clients" value={String(a.repeatClients)} />
            </Panel>
          </Group>

          <Group title="Busiest days (all 7)">
            <Panel className="gap-stack py-item">
              {a.busiestDays.map((d) => (
                <View key={d.name} className="flex-row items-center gap-item">
                  <Text className="w-[92px] text-[14px] text-card-foreground">{d.name}</Text>
                  <View className="h-[10px] flex-1 overflow-hidden rounded-full bg-muted">
                    <View
                      style={{
                        width: d.count > 0 ? `${Math.max(8, Math.round((d.count / maxDayCount) * 100))}%` : "0%",
                        height: "100%",
                        backgroundColor: colors.primary,
                        borderRadius: 999,
                      }}
                    />
                  </View>
                  <Text className="w-[28px] text-right font-body-semibold text-[14px] text-card-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                    {d.count}
                  </Text>
                </View>
              ))}
            </Panel>
          </Group>

          <Group title="Busiest start times">
            {a.busiestHours.length ? (
              <Panel className="gap-stack py-item">
                {visibleHours.map((r) => (
                  <Fact key={r.name} label={r.name} value={String(r.count)} />
                ))}
                {a.busiestHours.length > 3 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: timesExpanded }}
                    onPress={() => setTimesExpanded((v) => !v)}
                    className="min-h-[40px] flex-row items-center justify-center gap-inline rounded-full bg-primary/10 px-item active:opacity-70"
                  >
                    <Text className="font-body-semibold text-[13px] text-primary">
                      {timesExpanded ? "Hide extra times" : `Show all ${a.busiestHours.length} start times`}
                    </Text>
                    <SymbolIcon {...symbolProps(timesExpanded ? "chevron.up" : "chevron.down")} size={16} tintColor={colors.primary} />
                  </Pressable>
                ) : null}
              </Panel>
            ) : (
              <Nothing>No appointments in this period.</Nothing>
            )}
          </Group>

          <Ranked title="Top services" rows={a.topServices} empty="No bookings in this period." />
          <Ranked title="Top add-ons" rows={a.topAddOns} empty="No add-ons booked in this period." />
        </>
      )}
    </ScrollView>
  );
}
