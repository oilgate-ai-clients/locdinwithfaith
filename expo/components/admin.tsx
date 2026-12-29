import type { SFSymbol } from "expo-symbols";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";
import type { ReactNode } from "react";
import { Platform, Pressable, type TextInputProps, View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SkeletonCard } from "@/components/ui/Skeleton";
import { Text } from "@/components/ui/Text";
import { tick } from "@/lib/haptics";
import { formatUsd } from "@/lib/pricing";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

export function usd(amount: number): string {
  return formatUsd(amount);
}

export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** A titled group of content, with an optional text action at its trailing edge. */
export function Group({ title, action, children, className }: { title: string; action?: { label: string; onPress: () => void }; children: ReactNode; className?: string }) {
  return (
    <View className={cn("gap-item", className)}>
      <View className="min-h-[44px] flex-row items-end justify-between gap-item">
        <Text accessibilityRole="header" className="flex-1 font-display text-[28px] leading-[34px] text-foreground">
          {title}
        </Text>
        {action ? (
          <Pressable accessibilityRole="button" onPress={action.onPress} className="min-h-[44px] min-w-[44px] items-end justify-center active:opacity-60">
            <Text className="font-body-semibold text-[15px] text-primary">{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** Figures two to a row. */
export function StatGrid({ stats }: { stats: { label: string; value: string }[] }) {
  return (
    <View className="flex-row flex-wrap gap-item">
      {stats.map((s) => (
        <View key={s.label} accessible accessibilityLabel={`${s.label}, ${s.value}`} className="min-w-[140px] flex-1 basis-[45%] gap-inline rounded-card bg-card p-inset">
          <Text className="text-[13px] leading-[18px] text-muted-foreground">{s.label}</Text>
          <Text className="font-display text-[28px] leading-[34px] text-card-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {s.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <View className={cn("rounded-card bg-card px-inset py-stack", className)}>{children}</View>;
}

/** One line of a record: what it is, and its value. */
export function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View className="min-h-[40px] min-w-0 flex-row items-center justify-between gap-item py-inline">
      <Text className="min-w-0 shrink text-[15px] text-muted-foreground">{label}</Text>
      <Text
        className="min-w-0 flex-1 shrink text-right font-body-medium text-[15px] leading-[21px] text-card-foreground"
        style={Platform.OS === "web" ? ({ overflowWrap: "anywhere", wordBreak: "break-word" } as never) : undefined}
      >
        {value}
      </Text>
    </View>
  );
}

export function Tag({ label, strong = false }: { label: string; strong?: boolean }) {
  return (
    <View className={cn("self-start rounded-full px-stack py-[3px]", strong ? "bg-primary" : "border-hairline border-foreground/40")}>
      <Text className={cn("font-body-semibold text-[12px] leading-[16px]", strong ? "text-primary-foreground" : "text-foreground")}>{label}</Text>
    </View>
  );
}

/** A short set of choices, one or several of which can be on. */
export function Chips<T extends string>({ options, value, onChange, label }: { options: { label: string; value: T }[]; value: T | T[]; onChange: (value: T) => void; label: string }) {
  const many = Array.isArray(value);
  return (
    <View accessibilityRole={many ? undefined : "radiogroup"} accessibilityLabel={label} className="flex-row flex-wrap gap-stack">
      {options.map((o) => {
        const on = many ? value.includes(o.value) : value === o.value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole={many ? "checkbox" : "radio"}
            aria-checked={on}
            accessibilityLabel={o.label}
            onPress={() => {
              tick();
              onChange(o.value);
            }}
            className={cn("min-h-[44px] min-w-[44px] items-center justify-center rounded-full border-hairline px-inset active:opacity-70", on ? "border-primary bg-primary" : "border-foreground/30")}
          >
            <Text className={cn("font-body-medium text-[15px]", on ? "text-primary-foreground" : "text-foreground")}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, className, ...props }: TextInputProps & { label: string; className?: string }) {
  return (
    <View className="gap-inline">
      <Text className="font-body-medium text-[13px] leading-[18px] text-muted-foreground">{label}</Text>
      <Input accessibilityLabel={label} className={className} {...props} />
    </View>
  );
}

export function IconButton({ icon, label, onPress, disabled = false }: { icon: SFSymbol; label: string; onPress: () => void; disabled?: boolean }) {
  const colors = useThemeColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} className={cn("min-h-[44px] min-w-[44px] items-center justify-center rounded-full active:bg-primary/15", disabled && "opacity-30")}>
      <SymbolView {...symbolProps(icon)} size={20} tintColor={colors.primary} />
    </Pressable>
  );
}

/** The shape of rows that are on their way. */
export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <View accessibilityLabel="Loading" className="gap-item">
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
    </View>
  );
}

export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <View className="items-start gap-item rounded-card bg-card p-inset">
      <Text className="text-[15px] leading-[21px] text-card-foreground">{what} could not be loaded. Check your connection.</Text>
      <Button variant="tinted" onPress={onRetry}>
        Retry
      </Button>
    </View>
  );
}

export function Nothing({ children }: { children: string }) {
  return <Text className="py-stack text-[15px] leading-[21px] text-muted-foreground">{children}</Text>;
}

export function Problem({ children }: { children?: string }) {
  const colors = useThemeColors();
  if (!children) return null;
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="assertive" className="flex-row items-start gap-[6px]">
      <SymbolView {...symbolProps("exclamationmark.triangle.fill")} size={15} tintColor={colors.primary} style={{ marginTop: 1 }} />
      <Text className="flex-1 font-body-medium text-[13px] leading-[18px] text-primary">{children}</Text>
    </View>
  );
}
