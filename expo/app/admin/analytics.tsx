import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Fact, Group, LoadFailed, Loading, Nothing, Panel, percent, StatGrid, usd } from "@/components/admin";
import { SegmentedControl } from "@/components/native";
import { useAdmin } from "@/lib/admin-context";
import { analytics } from "@/lib/bookings";
import { readable } from "@/lib/layout";

type Period = "7" | "30" | "90" | "all";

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
  const [period, setPeriod] = useState<Period>("30");
  const a = analytics(admin.bookings, admin.outcomes, Date.now(), period === "all" ? undefined : Number(period));

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 32 }]}>
      <SegmentedControl
        value={period}
        onChange={setPeriod}
        options={[
          { label: "7 days", value: "7" },
          { label: "30 days", value: "30" },
          { label: "90 days", value: "90" },
          { label: "All time", value: "all" },
        ]}
      />
      {admin.loading ? (
        <Loading rows={6} />
      ) : admin.failed ? (
        <LoadFailed what="The studio's bookings" onRetry={admin.reload} />
      ) : (
        <>
          <StatGrid
            stats={[
              { label: "Bookings", value: String(a.bookings) },
              { label: "Gross revenue", value: usd(a.gross) },
              { label: "Deposits collected", value: usd(a.deposits) },
              { label: "Balance due", value: usd(a.balanceDue) },
              { label: "Average ticket", value: usd(a.averageTicket) },
              { label: "Cancelled or no-show", value: percent(a.lostRate) },
            ]}
          />
          <Group title="Clients and visits">
            <Panel>
              <Fact label="Studio visits" value={String(a.studio)} />
              <Fact label="Mobile visits" value={String(a.mobile)} />
              {period === "all" ? <Fact label="Clients" value={String(a.newClients)} /> : <Fact label="New clients" value={String(a.newClients)} />}
              {period === "all" ? null : <Fact label="Returning clients" value={String(a.repeatClients)} />}
            </Panel>
          </Group>
          <Ranked title="Top services" rows={a.topServices} empty="No bookings in this period." />
          <Ranked title="Top add-ons" rows={a.topAddOns} empty="No add-ons booked in this period." />
          <Ranked title="Busiest days" rows={a.busiestDays} empty="No appointments in this period." />
          <Ranked title="Busiest start times" rows={a.busiestHours} empty="No appointments in this period." />
        </>
      )}
    </ScrollView>
  );
}
