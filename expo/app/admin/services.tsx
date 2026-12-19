import { randomUUID } from "expo-crypto";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Field, Group, IconButton, LoadFailed, Loading, Nothing, Panel, Problem, Fact, Tag } from "@/components/admin";
import { PillButton } from "@/components/brand";
import { Toggle } from "@/components/native";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { services as published } from "@/lib/catalog";
import { readable } from "@/lib/layout";
import { money } from "@/lib/pricing";
import { buildMenu, type MenuEntry, menuToSaved, moveEntry, parseRules, parseSavedServices } from "@/lib/studio";
import { SETTING } from "@/lib/studio-context";

export default function ServicesAdminScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const toast = useToast();
  const savedMenu = admin.settings[SETTING.services];
  const savedRules = admin.settings[SETTING.rules];
  const [menu, setMenu] = useState<MenuEntry[]>([]);
  const [open, setOpen] = useState<string | undefined>();
  const [under, setUnder] = useState("20");
  const [over, setOver] = useState("35");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  // Start from what is saved; edits stay on this screen until Save.
  useEffect(() => {
    if (admin.loading || dirty) return;
    setMenu(buildMenu(parseSavedServices(savedMenu), admin.settings));
    const rules = parseRules(savedRules);
    setUnder(String(rules.travelUnder));
    setOver(String(rules.travelOver));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin.loading, savedMenu, savedRules]);

  function change(key: string, patch: Partial<MenuEntry>) {
    setDirty(true);
    setMenu((m) => m.map((e) => (e.key === key ? { ...e, ...patch } : e)));
  }

  function add() {
    const key = `custom-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    setDirty(true);
    setMenu((m) => [...m, { key, name: "New service", price: "", duration: "", desc: "", deposit: 20, active: false, custom: true }]);
    setOpen(key);
  }

  async function save() {
    const bad = menu.find((e) => !e.name.trim() || !Number.isFinite(e.deposit) || e.deposit < 0 || e.deposit > 1000);
    if (bad) return setProblem(`${bad.name.trim() || "A service"} needs a name and a deposit between $0 and $1,000.`);
    const fees = [Number(under), Number(over)];
    if (fees.some((f) => !Number.isFinite(f) || f < 0)) return setProblem("Enter both travel fees as dollar amounts.");
    setSaving(true);
    setProblem(undefined);
    try {
      await admin.saveSetting({
        [SETTING.services]: JSON.stringify(menuToSaved(menu.map((e) => ({ ...e, name: e.name.trim() })))),
        [SETTING.rules]: JSON.stringify({ ...parseRules(savedRules), travelUnder: fees[0], travelOver: fees[1] }),
      });
      setDirty(false);
      toast.show({ message: "Menu saved", symbol: "checkmark.circle" });
    } catch {
      setProblem("The menu could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 32 }]}>
        <Group title="Menu" action={{ label: "Add service", onPress: add }}>
          {admin.loading ? (
            <Loading rows={6} />
          ) : admin.failed ? (
            <LoadFailed what="The menu" onRetry={admin.reload} />
          ) : (
            menu.map((e, i) => {
              const base = published.find((s) => s.key === e.key);
              const mobile = e.key === "mobile";
              return (
                <Panel key={e.key} className="gap-stack py-item">
                  <View className="flex-row items-center gap-stack">
                    <View className="flex-1 gap-inline">
                      <Text className="font-body-semibold text-[17px] leading-[22px] text-card-foreground">{e.name || "New service"}</Text>
                      <Text className="text-[13px] leading-[18px] text-muted-foreground">{[e.price, e.duration, `${money(e.deposit)} deposit`].filter(Boolean).join(" · ")}</Text>
                      {e.active ? null : <Tag label="Hidden" />}
                    </View>
                    <IconButton icon="chevron.up" label={`Move ${e.name} up`} disabled={i === 0} onPress={() => { setDirty(true); setMenu((m) => moveEntry(m, i, i - 1)); }} />
                    <IconButton icon="chevron.down" label={`Move ${e.name} down`} disabled={i === menu.length - 1} onPress={() => { setDirty(true); setMenu((m) => moveEntry(m, i, i + 1)); }} />
                    <IconButton icon="pencil" label={`Edit ${e.name}`} onPress={() => setOpen(open === e.key ? undefined : e.key)} />
                  </View>
                  {open === e.key ? (
                    <View className="gap-item pt-stack">
                      <Field label="Name" value={e.name} onChangeText={(t) => change(e.key, { name: t })} />
                      <Field label="Price, as shown on the menu" value={e.price} onChangeText={(t) => change(e.key, { price: t })} placeholder="$70" />
                      <Field label="Time, as shown on the menu" value={e.duration} onChangeText={(t) => change(e.key, { duration: t })} placeholder="2 hr" />
                      <Field label="Deposit, in dollars" value={String(e.deposit)} onChangeText={(t) => change(e.key, { deposit: Number(t.replace(/[^0-9.]/g, "")) || 0 })} keyboardType="number-pad" />
                      <Field label="Description" value={e.desc} onChangeText={(t) => change(e.key, { desc: t })} multiline className="min-h-[72px]" textAlignVertical="top" />
                      <Toggle label="Shown to clients" value={e.active} onChange={(v) => change(e.key, { active: v })} />
                      {mobile ? (
                        <View className="gap-item">
                          <Field label="Travel fee under 30 minutes, in dollars" value={under} onChangeText={(t) => { setDirty(true); setUnder(t.replace(/[^0-9.]/g, "")); }} keyboardType="number-pad" />
                          <Field label="Travel fee at 30 minutes or more, in dollars" value={over} onChangeText={(t) => { setDirty(true); setOver(t.replace(/[^0-9.]/g, "")); }} keyboardType="number-pad" />
                        </View>
                      ) : null}
                      {base?.choices?.length || base?.addOns.length ? (
                        <View>
                          <Text className="font-body-medium text-[13px] leading-[18px] text-muted-foreground">Options and add-ons</Text>
                          {base.choices?.map((c) => <Fact key={c.key} label={c.name} value={`${c.from ? "From " : ""}${money(c.price)}${c.minutes ? ` · ${c.minutes} min` : ""}`} />)}
                          {base.addOns.map((a) => <Fact key={a.key} label={a.name} value={`+${money(a.price)}${a.minutes ? ` · +${a.minutes} min` : ""}`} />)}
                        </View>
                      ) : null}
                      {e.custom ? (
                        <Button variant="ghost" onPress={() => { setDirty(true); setMenu((m) => m.filter((x) => x.key !== e.key)); }}>
                          Remove this service
                        </Button>
                      ) : null}
                    </View>
                  ) : null}
                </Panel>
              );
            })
          )}
          {!admin.loading && !admin.failed && !menu.length ? <Nothing>Add your first service.</Nothing> : null}
        </Group>
        <View className="gap-item">
          <Problem>{problem}</Problem>
          <PillButton label={saving ? "Saving…" : "Save menu"} disabled={saving || !dirty} onPress={save} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
