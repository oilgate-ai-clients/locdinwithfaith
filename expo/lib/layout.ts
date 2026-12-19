import { useWindowDimensions, type ViewStyle } from "react-native";

import { space } from "./theme";

/** The widest a column of text and controls reads well on mobile/tablet, in points. */
export const READABLE_WIDTH = 640;
/** Desktop breakpoint and wide container width. */
export const DESKTOP_BREAKPOINT = 900;
export const DESKTOP_MAX_WIDTH = 1160;

/**
 * Keeps narrow viewports in one readable, centred column; wide desktop viewports (>=900px) use useWideStyle().
 */
export const readable: ViewStyle = { width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" };

export function useIsDesktop(): boolean {
  return useWindowDimensions().width >= DESKTOP_BREAKPOINT;
}

export function useWideStyle(maxWidth: number = DESKTOP_MAX_WIDTH): ViewStyle {
  const { width } = useWindowDimensions();
  return {
    width: "100%",
    maxWidth: width >= DESKTOP_BREAKPOINT ? maxWidth : READABLE_WIDTH,
    alignSelf: "center",
  };
}

/**
 * How many columns of at least `minWidth` fit the window, for grids that should grow on wide screens.
 */
export function useColumns(minWidth: number, gap: number = space.item, margin: number = space.margin) {
  const { width } = useWindowDimensions();
  const capped = width >= DESKTOP_BREAKPOINT ? Math.min(width, DESKTOP_MAX_WIDTH) : width;
  const inner = capped - margin * 2;
  const columns = Math.max(1, Math.floor((inner + gap) / (minWidth + gap)));
  return { columns, width: (inner - gap * (columns - 1)) / columns };
}
