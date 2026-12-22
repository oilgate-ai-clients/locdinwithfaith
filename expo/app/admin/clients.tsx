import { router } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, LoadFailed, Loading, Nothing, Tag, usd } from "@/components/admin";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useAdmin } from "@/lib/admin-context";
import { appointmentLabel } from "@/lib/availability";
import { roster } from "@/lib/bookings";
import { useWideStyle } from "@/lib/layout";

type Filter = "all" | "repeat" | "mobile" | "email" | "sms";

export default function ClientsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const wide = useWideStyle(960);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const all = useMemo(
    () => roster(admin.bookings, admin.profiles, admin.outcomes, Date.now(), admin.clientPrefs),
    [admin.bookings, admin.profiles, admin.outcomes, admin.clientPrefs],
  );
  const term = search.trim().toLowerCase();
  const digits = term.replace(/\D/g, "");
  const shown = all.filter((c) => {
    if (filter === "repeat" && c.bookings.length < 2) return false;
    if (filter === "mobile" && c.prefers !== "mobile") return false;
    if (filter === "email" && !c.emailUpdates) return false;
    if (filter === "sms" && !c.smsUpdates) return false;
    if (!term) return true;
    return c.name.toLowerCase().includes(term) || c.email.toLowerCase().includes(term) || (digits.length > 2 && c.phone.replace(/\D/g, "").includes(digits));
  });

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <FlatList
        className="flex-1 bg-background"
        keyboardShouldPersistTaps="handled"
        data={admin.loading || admin.failed ? [] : shown}
        keyExtractor={(c) => c.key}
        contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 12 }]}
        ListHeaderComponent={
          <View className="gap-item pb-stack">
            <Input value={search} onChangeText={setSearch} placeholder="Search name, phone or email" autoCapitalize="none" autoCorrect={false} accessibilityLabel="Search clients" />
            <Chips
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { label: "All", value: "all" },
                { label: "Repeat", value: "repeat" },
                { label: "Mobile", value: "mobile" },
                { label: "Email on", value: "email" },
                { label: "Texts on", value: "sms" },
              ]}
            />
          </View>
        }
        ListEmptyComponent={admin.loading ? <Loading /> : admin.failed ? <LoadFailed what="The client list" onRetry={admin.reload} /> : <Nothing>{all.length ? "No client matches that." : "Clients appear here with their first booking request."}</Nothing>}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" accessibilityLabel={`${item.name || item.email}, open record`} onPress={() => router.push({ pathname: "/admin/client", params: { key: item.key } })} className="gap-stack rounded-card bg-card p-inset active:opacity-70">
            <View className="flex-row items-start justify-between gap-item">
              <Text className="flex-1 font-body-semibold text-[17px] leading-[22px] text-card-foreground">{item.name || item.email || "Client"}</Text>
              <Text accessibilityLabel={`Booked value ${usd(item.booked)}, deposits received ${usd(item.collected)}`} className="font-body-semibold text-[15px] text-primary">{usd(item.booked)} booked</Text>
            </View>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">{[item.phone, item.email].filter(Boolean).join(" · ")}</Text>
            <View className="flex-row flex-wrap items-center gap-[6px]">
              <Tag label={`${item.visits} completed`} />
              {item.outstanding ? <Tag label={`${usd(item.outstanding)} owed`} /> : null}
              <Tag label={item.prefers === "mobile" ? "Mobile" : "Studio"} />
              <Tag strong={item.emailUpdates} label={item.emailUpdates ? "Email on" : "Email off"} />
              <Tag strong={item.smsUpdates} label={item.smsUpdates ? "SMS on" : "SMS off"} />
            </View>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">
              {item.lastVisit ? `Last visit ${appointmentLabel(item.lastVisit)}` : "No completed visit yet"}
              {item.preferredService ? ` · ${item.preferredService}` : ""}
            </Text>
          </Pressable>
        )}
      />
    </KeyboardAvoidingView>
  );
}
