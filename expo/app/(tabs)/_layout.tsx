import { NativeTabs } from "expo-router/native-tabs";

import { ErrorBoundary } from "@/components/error-boundary";
import { usePlatformTabsOptions } from "@/components/native";
import { tabs } from "@/lib/tabs";
import { useThemeColors } from "@/lib/theme";

export { ErrorBoundary };
export const unstable_settings = {
  screenErrorBoundary: ErrorBoundary,
};

export default function TabsLayout() {
  const platform = usePlatformTabsOptions();
  const colors = useThemeColors();
  return (
    <NativeTabs {...platform} tintColor={colors.primary} indicatorColor={colors.secondary} labelVisibilityMode="labeled">
      {tabs.map((tab) => (
        <NativeTabs.Trigger key={tab.name} name={tab.name} disableAutomaticContentInsets={tab.name === "index"}>
          <NativeTabs.Trigger.Icon sf={tab.sf} md={tab.md} />
          <NativeTabs.Trigger.Label>{tab.title}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
