import { Platform, Pressable, View } from "react-native";

import { Text } from "@/components/ui/Text";
import { tick } from "@/lib/haptics";
import { useAppColorScheme, useThemeColors } from "@/lib/theme";

import type { ToggleProps } from "./types";

/**
 * Custom branded pink/burgundy pill toggle replacing native `<Switch>` (which drew teal/black outlines on web).
 */
export function Toggle({ label, detail, value, onChange, disabled = false, tint }: ToggleProps) {
  const c = useThemeColors();
  const dark = useAppColorScheme() === "dark";
  const activeTrack = tint ?? c.primary;
  const offTrack = dark ? "#362632" : "#E8CFD9";
  const offBorder = dark ? "rgba(255,107,181,0.35)" : "rgba(158,20,87,0.28)";
  const thumbColor = value ? (dark ? "#12080D" : "#FFFFFF") : dark ? "#FDF6F9" : "#FFFFFF";

  const flip = () => {
    if (disabled) return;
    tick();
    onChange(!value);
  };

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      aria-checked={value}
      disabled={disabled}
      onPress={flip}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 48,
          opacity: disabled ? 0.5 : 1,
          paddingVertical: 4,
        },
        Platform.OS === "web" ? ({ outlineStyle: "none", cursor: disabled ? "default" : "pointer" } as object) : null,
      ]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text className="font-body-medium text-[16px] leading-[22px] text-foreground">{label}</Text>
        {detail ? <Text className="text-[13px] leading-[18px] text-muted-foreground">{detail}</Text> : null}
      </View>
      <View
        style={[
          {
            width: 50,
            height: 30,
            borderRadius: 15,
            padding: 3,
            backgroundColor: value ? activeTrack : offTrack,
            borderWidth: 1,
            borderColor: value ? activeTrack : offBorder,
            justifyContent: "center",
          },
          Platform.OS === "web" ? ({ transition: "background-color 180ms ease, border-color 180ms ease" } as object) : null,
        ]}
      >
        <View
          style={[
            {
              width: 22,
              height: 22,
              borderRadius: 11,
              backgroundColor: thumbColor,
              transform: [{ translateX: value ? 20 : 0 }],
            },
            Platform.OS === "web"
              ? ({
                  transition: "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)",
                  boxShadow: "0 1px 3px rgba(0,0,0,0.22)",
                } as object)
              : null,
          ]}
        />
      </View>
    </Pressable>
  );
}
