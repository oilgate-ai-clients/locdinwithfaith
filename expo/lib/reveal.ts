// Where a horizontal tab strip should scroll so the active tab is fully visible, moving as little as possible.
// Returns undefined when the tab is already fully in view (so a manual scroll is left alone) or layout is unknown.

export function revealOffset(
  tab: { x: number; width: number } | undefined,
  scrollX: number,
  viewport: number,
  contentWidth: number,
  edge = 44,
): number | undefined {
  if (!tab || viewport <= 0 || contentWidth <= viewport) return undefined;
  const max = Math.max(0, contentWidth - viewport);
  const left = tab.x - edge;
  const right = tab.x + tab.width + edge;
  let next: number | undefined;
  if (left < scrollX) next = left;
  else if (right > scrollX + viewport) next = right - viewport;
  if (next === undefined) return undefined;
  return Math.round(Math.max(0, Math.min(max, next)));
}
