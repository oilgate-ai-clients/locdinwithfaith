import { randomUUID } from "expo-crypto";
import { useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, Field, Group, IconButton, LoadFailed, Loading, Nothing, Panel, Problem, Tag } from "@/components/admin";
import { BookingRowCard } from "@/components/admin-booking";
import { PillButton } from "@/components/brand";
import { SegmentedControl, Toggle } from "@/components/native";
import { DayStrip, TimeChips } from "@/components/slot-picker";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { createBlock, plainError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { appointmentLabel, dayParts, phoenixDayKey, phoenixInstant, slotsForDay } from "@/lib/availability";
import { isBlock, startOf, stateOf } from "@/lib/bookings";
import { tick } from "@/lib/haptics";
import { useWideStyle } from "@/lib/layout";
import { clockLabel, DAY_NAMES, DAY_ORDER, hoursToSaved } from "@/lib/studio";
import { type DayLocationKind, DEFAULT_STUDIO_ADDRESS, locationForDate, locationScheduleFrom, SETTING, useStudio } from "@/lib/studio-context";
import { cn } from "@/lib/utils";

const LENGTHS = [
  { label: "30 min", value: "30" },
  { label: "1 hr", value: "60" },
  { label: "2 hr", value: "120" },
  { label: "4 hr", value: "240" },
  { label: "8 hr", value: "480" },
];

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Full 24-hour day (12:00 AM to 11:45 PM, zero 8:00 AM floor). */
const HOUR_SLOTS = [...Array.from({ length: 48 }, (_, i) => i * 30), 1425];

function keyFromYMD(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export default function CalendarScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const auth = useAuth();
  const studio = useStudio();
  const toast = useToast();
  const wide = useWideStyle(960);

  const now = useMemo(() => Date.now(), []);
  const today = phoenixDayKey(now);
  const [todayY, todayM] = today.split("-").map(Number);

  const [view, setView] = useState<"month" | "week">("month");
  const [monthCursor, setMonthCursor] = useState({ year: todayY, month: todayM - 1 });
  const [day, setDay] = useState(today);

  // Week strip covers 7 days before today through 90 days ahead.
  const weekDays = useMemo(
    () => Array.from({ length: 98 }, (_, i) => phoenixDayKey(phoenixInstant(today, 720) + (i - 7) * 86_400_000)),
    [today],
  );

  // Location schedule (real date overrides + 2 editable address presets).
  const [studioPreset, setStudioPreset] = useState(DEFAULT_STUDIO_ADDRESS);
  const [homePreset, setHomePreset] = useState("");
  const [dateLocations, setDateLocations] = useState<Record<string, DayLocationKind>>({});
  const [dayLocations, setDayLocations] = useState<Record<number, DayLocationKind>>({ 0: "studio", 1: "studio", 2: "studio", 3: "studio", 4: "studio", 5: "studio", 6: "studio" });
  const [editingPresets, setEditingPresets] = useState(false);
  const [savingLocation, setSavingLocation] = useState(false);

  // Block off time & tap-to-pick hours editor
  const [blocking, setBlocking] = useState(false);
  const [length, setLength] = useState("60");
  const [minute, setMinute] = useState<number | undefined>();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const [savingBlock, setSavingBlock] = useState(false);

  const [editingHours, setEditingHours] = useState(false);
  const selectedWeekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  const [dayOpen, setDayOpen] = useState(true);
  const [openMin, setOpenMin] = useState(0);
  const [closeMin, setCloseMin] = useState(1410);
  const [savingHours, setSavingHours] = useState(false);

  useEffect(() => {
    if (admin.loading || admin.failed) return;
    const sched = locationScheduleFrom(admin.settings);
    setStudioPreset(sched.studioAddress || DEFAULT_STUDIO_ADDRESS);
    setHomePreset(sched.homeAddress);
    setDateLocations(sched.dateLocations);
    setDayLocations(sched.dayLocations);
  }, [admin.loading, admin.failed, admin.settings]);

  useEffect(() => {
    const h = studio.week[selectedWeekday];
    setDayOpen(Boolean(h));
    setOpenMin(h?.open ?? 0);
    setCloseMin(h?.close ?? 1410);
  }, [selectedWeekday, studio.week]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of admin.bookings) {
      const at = startOf(b);
      if (at !== undefined && stateOf(b, admin.outcomes) !== "cancelled") {
        const k = phoenixDayKey(at);
        map.set(k, (map.get(k) ?? 0) + 1);
      }
    }
    return map;
  }, [admin.bookings, admin.outcomes]);

  const onDay = useMemo(
    () =>
      admin.bookings
        .filter((b) => {
          const at = startOf(b);
          return at !== undefined && phoenixDayKey(at) === day && stateOf(b, admin.outcomes) !== "cancelled";
        })
        .sort((a, b) => (startOf(a) ?? 0) - (startOf(b) ?? 0)),
    [admin.bookings, admin.outcomes, day],
  );

  const upcoming = useMemo(
    () =>
      admin.bookings
        .filter((b) => {
          if (isBlock(b)) return false;
          const at = startOf(b);
          const st = stateOf(b, admin.outcomes);
          return at !== undefined && at >= phoenixInstant(today, 0) && st !== "cancelled" && st !== "completed";
        })
        .sort((a, b) => (startOf(a) ?? 0) - (startOf(b) ?? 0))
        .slice(0, 12),
    [admin.bookings, admin.outcomes, today],
  );

  const busy = useMemo(
    () =>
      admin.bookings
        .filter((b) => b.status === "confirmed" && startOf(b) !== undefined)
        .map((b) => ({ start: startOf(b) ?? 0, end: (startOf(b) ?? 0) + b.duration_minutes * 60_000 })),
    [admin.bookings],
  );

  const hours = studio.week[selectedWeekday];
  const starts = slotsForDay(day, Number(length), Date.now(), busy, { noticeHours: 0, windowDays: 120 }, studio.week);
  const p = dayParts(day);

  const draftSchedule = { studioAddress: studioPreset.trim() || DEFAULT_STUDIO_ADDRESS, homeAddress: homePreset.trim(), dayLocations, dateLocations };
  const selectedLoc = locationForDate(draftSchedule, day);

  // Month grid cells
  const monthCells = useMemo(() => {
    const first = new Date(Date.UTC(monthCursor.year, monthCursor.month, 1));
    const lead = first.getUTCDay();
    const daysInMonth = new Date(Date.UTC(monthCursor.year, monthCursor.month + 1, 0)).getUTCDate();
    const cells: ({ key: string; day: number } | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ key: keyFromYMD(monthCursor.year, monthCursor.month, d), day: d });
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [monthCursor]);

  function shiftMonth(delta: number) {
    setMonthCursor((prev) => {
      const d = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });
  }

  async function saveLocationSchedule(next: typeof draftSchedule, done: string) {
    setSavingLocation(true);
    try {
      await admin.saveSetting({ [SETTING.locationSchedule]: JSON.stringify(next) });
      setDateLocations(next.dateLocations);
      setDayLocations(next.dayLocations);
      setStudioPreset(next.studioAddress);
      setHomePreset(next.homeAddress);
      toast.show({ message: done, symbol: "checkmark.circle" });
    } catch {
      toast.show({ message: "Location schedule could not be saved. Try again.", symbol: "exclamationmark.triangle" });
    } finally {
      setSavingLocation(false);
    }
  }

  function setLocationForSelectedDate(kind: DayLocationKind) {
    const next = { ...draftSchedule, dateLocations: { ...dateLocations, [day]: kind } };
    saveLocationSchedule(next, `${p.month} ${p.day} set to ${kind === "home" ? "Home Studio" : "Main Studio"}`);
  }

  async function block() {
    if (minute === undefined) return setProblem("Pick when the block starts.");
    setSavingBlock(true);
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
      setSavingBlock(false);
    }
  }

  async function saveDayHours() {
    if (dayOpen && closeMin <= openMin) {
      toast.show({ message: "Close time must be after open time", symbol: "exclamationmark.triangle" });
      return;
    }
    setSavingHours(true);
    try {
      const nextWeek = { ...studio.week, [selectedWeekday]: dayOpen ? { open: openMin, close: closeMin } : undefined };
      await admin.saveSetting({ [SETTING.hours]: hoursToSaved(nextWeek) });
      setEditingHours(false);
      toast.show({ message: `${DAY_NAMES[selectedWeekday]} hours updated`, symbol: "checkmark.circle" });
    } catch {
      toast.show({ message: "Hours could not be saved. Try again.", symbol: "exclamationmark.triangle" });
    } finally {
      setSavingHours(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 24 }]}>
        <View className="gap-item">
          <SegmentedControl
            value={view}
            onChange={setView}
            options={[
              { label: "Month", value: "month" },
              { label: "Week", value: "week" },
            ]}
          />

          {view === "month" ? (
            <Panel className="gap-stack py-item">
              <View className="flex-row items-center justify-between">
                <IconButton icon="chevron.left" label="Previous month" onPress={() => shiftMonth(-1)} />
                <Text accessibilityRole="header" className="font-display text-[24px] leading-[28px] text-card-foreground">
                  {MONTH_NAMES[monthCursor.month]} {monthCursor.year}
                </Text>
                <IconButton icon="chevron.right" label="Next month" onPress={() => shiftMonth(1)} />
              </View>
              <View className="flex-row">
                {WEEKDAY_HEADERS.map((h) => (
                  <Text key={h} className="flex-1 text-center font-body-semibold text-[12px] text-muted-foreground">
                    {h}
                  </Text>
                ))}
              </View>
              <View className="flex-row flex-wrap">
                {monthCells.map((cell, idx) => {
                  if (!cell) return <View key={`empty-${idx}`} style={{ width: "14.2857%", height: 50 }} />;
                  const selected = cell.key === day;
                  const isToday = cell.key === today;
                  const count = counts.get(cell.key) ?? 0;
                  const loc = locationForDate(draftSchedule, cell.key);
                  return (
                    <Pressable
                      key={cell.key}
                      accessibilityRole="button"
                      accessibilityLabel={`${cell.key}, ${count} bookings, ${loc === "home" ? "home studio" : "main studio"}`}
                      onPress={() => {
                        tick();
                        setDay(cell.key);
                        setMinute(undefined);
                      }}
                      style={{ width: "14.2857%", height: 50, alignItems: "center", justifyContent: "center" }}
                      className="active:opacity-70"
                    >
                      <View
                        className={cn(
                          "h-[40px] w-[40px] items-center justify-center rounded-full",
                          selected ? "bg-primary" : isToday ? "border-[1.5px] border-primary" : "",
                        )}
                      >
                        <Text className={cn("font-body-semibold text-[14px]", selected ? "text-primary-foreground" : "text-card-foreground")}>
                          {cell.day}
                        </Text>
                        <View className="mt-[2px] flex-row items-center gap-[3px]">
                          {count > 0 ? <View className={cn("h-[5px] w-[5px] rounded-full", selected ? "bg-primary-foreground" : "bg-primary")} /> : null}
                          {loc === "home" ? <View className={cn("h-[4px] w-[8px] rounded-full", selected ? "bg-primary-foreground/80" : "bg-foreground/40")} /> : null}
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              <View className="flex-row flex-wrap items-center justify-between gap-stack pt-inline">
                <Text className="text-[12px] text-muted-foreground">Pink dot = booked · bar = Home Studio</Text>
                <Pressable onPress={() => { setDay(today); setMonthCursor({ year: todayY, month: todayM - 1 }); }} className="active:opacity-60">
                  <Text className="font-body-semibold text-[13px] text-primary">Jump to today</Text>
                </Pressable>
              </View>
            </Panel>
          ) : (
            <DayStrip days={weekDays} value={day} onChange={(d) => { setDay(d); setMinute(undefined); }} dim={(d) => !counts.has(d)} />
          )}
        </View>

        <Group title={`${p.weekday}, ${p.month} ${p.day}`} action={{ label: editingHours ? "Done" : "Edit hours", onPress: () => setEditingHours((v) => !v) }}>
          <View className="flex-row flex-wrap items-center gap-stack">
            <Tag strong={selectedLoc === "home"} label={selectedLoc === "home" ? "Home Studio" : "Main Studio"} />
            <Text className="text-[13px] leading-[18px] text-muted-foreground">
              {hours ? `Open ${clockLabel(hours.open)} – ${clockLabel(hours.close)}, Phoenix time` : "Closed this day"}
            </Text>
          </View>

          {editingHours ? (
            <Panel className="gap-item py-item">
              <Text className="font-body-semibold text-[15px] text-card-foreground">Tap-to-pick {DAY_NAMES[selectedWeekday]} hours</Text>
              <Toggle label={`Open on ${DAY_NAMES[selectedWeekday]}s`} value={dayOpen} onChange={setDayOpen} />
              {dayOpen ? (
                <View className="gap-stack">
                  <Text className="text-[13px] font-body-medium text-muted-foreground">Opening time: {clockLabel(openMin)}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {HOUR_SLOTS.filter((m) => m < 1380).map((m) => (
                      <Pressable key={`o-${m}`} onPress={() => setOpenMin(m)} className={cn("min-h-[38px] items-center justify-center rounded-full border-hairline px-item", openMin === m ? "border-primary bg-primary" : "border-foreground/20 bg-background")}>
                        <Text className={cn("text-[13px] font-body-medium", openMin === m ? "text-primary-foreground" : "text-foreground")}>{clockLabel(m, true)}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  <Text className="text-[13px] font-body-medium text-muted-foreground">Closing time: {clockLabel(closeMin)}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {HOUR_SLOTS.filter((m) => m > openMin).map((m) => (
                      <Pressable key={`c-${m}`} onPress={() => setCloseMin(m)} className={cn("min-h-[38px] items-center justify-center rounded-full border-hairline px-item", closeMin === m ? "border-primary bg-primary" : "border-foreground/20 bg-background")}>
                        <Text className={cn("text-[13px] font-body-medium", closeMin === m ? "text-primary-foreground" : "text-foreground")}>{clockLabel(m, true)}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              ) : null}
              <PillButton label={savingHours ? "Saving…" : "Save weekday hours"} disabled={savingHours} onPress={saveDayHours} />
            </Panel>
          ) : null}

          {admin.loading ? (
            <Loading rows={3} />
          ) : admin.failed ? (
            <LoadFailed what="The calendar" onRetry={admin.reload} />
          ) : onDay.length ? (
            onDay.map((b) => <BookingRowCard key={b.id} booking={b} outcomes={admin.outcomes} timeOnly />)
          ) : (
            <Nothing>{`Nothing booked on ${p.month} ${p.day}.`}</Nothing>
          )}
        </Group>

        <Group title={`Location for ${p.month} ${p.day}`} action={{ label: editingPresets ? "Close" : "Edit presets", onPress: () => setEditingPresets((v) => !v) }}>
          <Panel className="gap-item py-item">
            <Text className="text-[13px] leading-[18px] text-muted-foreground">
              Set where Faith works on this exact date. Mobile travel estimates automatically route from this address.
            </Text>
            <View className="flex-row gap-stack">
              <View className="flex-1">
                <Button variant={selectedLoc === "studio" ? "default" : "tinted"} disabled={savingLocation} onPress={() => setLocationForSelectedDate("studio")}>
                  Main Studio
                </Button>
              </View>
              <View className="flex-1">
                <Button variant={selectedLoc === "home" ? "default" : "tinted"} disabled={savingLocation} onPress={() => setLocationForSelectedDate("home")}>
                  Home Studio
                </Button>
              </View>
            </View>
            <Text className="text-[13px] leading-[18px] text-card-foreground">
              Active preset: {selectedLoc === "home" ? (homePreset.trim() || "Home Studio (add address below)") : studioPreset}
            </Text>
            {dateLocations[day] ? (
              <Pressable onPress={() => { const nextDates = { ...dateLocations }; delete nextDates[day]; saveLocationSchedule({ ...draftSchedule, dateLocations: nextDates }, "Cleared date override"); }}>
                <Text className="font-body-medium text-[13px] text-primary">Reset to {DAY_NAMES[selectedWeekday]} default</Text>
              </Pressable>
            ) : null}
            {editingPresets ? (
              <View className="gap-item pt-stack">
                <Field label="Preset 1 — Main Studio address" value={studioPreset} onChangeText={setStudioPreset} autoComplete="street-address" />
                <Field label="Preset 2 — Home Studio address" value={homePreset} onChangeText={setHomePreset} placeholder="Enter home studio street, city, ZIP" autoComplete="street-address" />
                <Text className="text-[13px] font-body-medium text-muted-foreground">Default weekday locations</Text>
                {DAY_ORDER.map((d) => {
                  const isHome = dayLocations[d] === "home";
                  return (
                    <Toggle
                      key={`wd-${d}`}
                      label={DAY_NAMES[d]}
                      detail={isHome ? (homePreset.trim() || "Home Studio") : studioPreset}
                      value={isHome}
                      onChange={(v) => setDayLocations((prev) => ({ ...prev, [d]: v ? "home" : "studio" }))}
                    />
                  );
                })}
                <PillButton label={savingLocation ? "Saving…" : "Save address presets & defaults"} disabled={savingLocation} onPress={() => saveLocationSchedule(draftSchedule, "Location presets saved")} />
              </View>
            ) : null}
          </Panel>
        </Group>

        <Group title="Block off time" action={blocking ? { label: "Close", onPress: () => setBlocking(false) } : { label: "Add", onPress: () => setBlocking(true) }}>
          {blocking ? (
            <View className="gap-item">
              <Chips label="How long" options={LENGTHS} value={length} onChange={(v) => { setLength(v); setMinute(undefined); }} />
              {starts.length ? <TimeChips slots={starts} value={minute} onChange={setMinute} /> : <Nothing>{hours ? "No stretch this long is free inside studio hours on this day." : "The studio is closed this day, so no clients can book it."}</Nothing>}
              <Field label="Reason (only you see this)" value={reason} onChangeText={setReason} maxLength={200} />
              <Problem>{problem}</Problem>
              <PillButton label={savingBlock ? "Blocking…" : "Block this time"} disabled={savingBlock || minute === undefined} onPress={block} />
            </View>
          ) : (
            <Nothing>Tap Add to block off a slot with tap-to-pick times.</Nothing>
          )}
        </Group>

        <Group title="Upcoming bookings">
          {admin.loading ? (
            <Loading rows={3} />
          ) : upcoming.length ? (
            upcoming.map((b) => <BookingRowCard key={`up-${b.id}`} booking={b} outcomes={admin.outcomes} />)
          ) : (
            <Nothing>No upcoming bookings on the books yet.</Nothing>
          )}
        </Group>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
