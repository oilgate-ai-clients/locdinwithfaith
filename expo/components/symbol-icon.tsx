import { SymbolView as ExpoSymbolView, type SymbolViewProps } from "expo-symbols";

/**
 * Cross-platform icon wrapper.
 * Native iOS/Android uses `expo-symbols`; web uses crisp inline SVGs (`symbol-icon.web.tsx`).
 */
export function SymbolIcon(props: SymbolViewProps) {
  return <ExpoSymbolView {...props} />;
}

export { SymbolIcon as SymbolView };
