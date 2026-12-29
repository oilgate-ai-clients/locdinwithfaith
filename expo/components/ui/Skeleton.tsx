import { useEffect, useRef } from "react";
import { Animated, type StyleProp, View, type ViewStyle } from "react-native";

import { cn } from "@/lib/utils";

/** Shared pulsing skeleton bar used across all loading states in the app. */
export function SkeletonBlock({ className, style }: { className?: string; style?: StyleProp<ViewStyle> }) {
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.9, duration: 750, useNativeDriver: false }),
        Animated.timing(opacity, { toValue: 0.45, duration: 750, useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return <Animated.View style={[{ opacity }, style]} className={cn("rounded-control bg-muted", className)} />;
}

/** Shared card-shaped loading placeholder matching Faith's card surfaces. */
export function SkeletonCard({ className }: { className?: string }) {
  return (
    <View className={cn("gap-stack rounded-card bg-card p-inset", className)}>
      <SkeletonBlock className="h-[18px] w-[48%]" />
      <SkeletonBlock className="h-[14px] w-[78%]" />
    </View>
  );
}
