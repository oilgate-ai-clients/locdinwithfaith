import { useNavigation } from "expo-router";
import { useEffect, useRef } from "react";

/**
 * A fresh tap on a bottom tab opens that tab at the top, instead of wherever it was last scrolled. Only a tab press
 * does this: deep links, in-page anchors and browser back keep their own positions.
 */
export function useTopOnTabPress(scrollToTop: () => void) {
  const navigation = useNavigation();
  const latest = useRef(scrollToTop);
  latest.current = scrollToTop;
  useEffect(() => {
    const add = navigation.addListener as unknown as (event: string, cb: () => void) => () => void;
    return add("tabPress", () => {
      latest.current();
      // Again after the tab has painted, in case it was not mounted or laid out yet.
      setTimeout(() => latest.current(), 0);
    });
  }, [navigation]);
}
