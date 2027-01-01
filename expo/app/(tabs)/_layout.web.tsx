import { router, useGlobalSearchParams } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { useEffect } from "react";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";

import { ErrorBoundary } from "@/components/error-boundary";
import { FloatingTabBar } from "@/components/floating-tab-bar";
import { resolveTabQueryRoute, tabs } from "@/lib/tabs";
import { useThemeColors } from "@/lib/theme";

export { ErrorBoundary };
export const unstable_settings = {
  screenErrorBoundary: ErrorBoundary,
};

export default function TabsLayout() {
  const colors = useThemeColors();
  const { tab } = useGlobalSearchParams<{ tab?: string | string[] }>();

  useEffect(() => {
    const target = resolveTabQueryRoute(tab);
    if (target) {
      router.replace(target);
    }
  }, [tab]);

  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.primary }} tabBar={(props) => <FloatingTabBar {...props} />}>
      {tabs.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarIcon: ({ color, size }) => <SymbolView name={{ web: tab.web }} tintColor={color} size={size} />,
          }}
        />
      ))}
    </Tabs>
  );
}
