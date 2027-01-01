import { Tabs } from "expo-router/js-tabs";
import { SymbolIcon as SymbolView } from "@/components/symbol-icon";

import { ErrorBoundary } from "@/components/error-boundary";
import { FloatingTabBar } from "@/components/floating-tab-bar";
import { tabs } from "@/lib/tabs";
import { useThemeColors } from "@/lib/theme";

export { ErrorBoundary };
export const unstable_settings = {
  screenErrorBoundary: ErrorBoundary,
};

export default function TabsLayout() {
  const colors = useThemeColors();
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
