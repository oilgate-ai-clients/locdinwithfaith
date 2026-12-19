import { FlatList, Pressable, View } from "react-native";

import { Text } from "@/components/ui/Text";
import { dayParts, timeLabel } from "@/lib/availability";
import { tick } from "@/lib/haptics";
import { cn } from "@/lib/utils";

/** A strip of Phoenix days. A day with `dim` set has nothing to offer but can still be opened. */
export function DayStrip({ days, value, onChange, dim }: { days: string[]; value: string | undefined; onChange: (day: string) => void; dim?: (day: string) => boolean }) {
  return (
    <FlatList
      horizontal
      showsHorizontalScrollIndicator={false}
      data={days}
      keyExtractor={(d) => d}
      initialScrollIndex={value ? Math.max(0, days.indexOf(value)) : 0}
      getItemLayout={(_, index) => ({ length: 64, offset: 64 * index, index })}
      accessibilityRole="radiogroup"
      accessibilityLabel="Day"
      renderItem={({ item }) => {
        const p = dayParts(item);
        const on = item === value;
        return (
          <Pressable
            accessibilityRole="radio"
            aria-checked={on}
            accessibilityLabel={`${p.weekday}, ${p.month} ${p.day}`}
            onPress={() => {
              tick();
              onChange(item);
            }}
            style={{ width: 56, marginRight: 8 }}
            className={cn("min-h-[64px] items-center justify-center gap-inline rounded-card border-hairline active:opacity-70", on ? "border-primary bg-primary" : "border-foreground/20 bg-card", dim?.(item) && !on && "opacity-50")}
          >
            <Text className={cn("text-[12px] leading-[16px]", on ? "text-primary-foreground" : "text-muted-foreground")}>{p.weekday}</Text>
            <Text className={cn("font-body-semibold text-[17px] leading-[22px]", on ? "text-primary-foreground" : "text-card-foreground")}>{p.day}</Text>
            <Text className={cn("text-[11px] leading-[14px]", on ? "text-primary-foreground" : "text-muted-foreground")}>{p.month}</Text>
          </Pressable>
        );
      }}
    />
  );
}

/** Start times for one day, in minutes after Phoenix midnight. */
export function TimeChips({ slots, value, onChange }: { slots: number[]; value: number | undefined; onChange: (minute: number) => void }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Start time" className="flex-row flex-wrap gap-stack">
      {slots.map((s) => {
        const on = s === value;
        return (
          <Pressable
            key={s}
            accessibilityRole="radio"
            aria-checked={on}
            accessibilityLabel={timeLabel(s)}
            onPress={() => {
              tick();
              onChange(s);
            }}
            className={cn("min-h-[44px] min-w-[92px] items-center justify-center rounded-full border-hairline px-item active:opacity-70", on ? "border-primary bg-primary" : "border-foreground/30")}
          >
            <Text className={cn("font-body-medium text-[15px]", on ? "text-primary-foreground" : "text-foreground")}>{timeLabel(s)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
