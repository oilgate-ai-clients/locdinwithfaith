// Faith's per-date location: Main Studio or Home Studio. Plain module (no React) so pricing, travel and tests share it.

export type DayLocationKind = "studio" | "home";

export interface LocationScheduleShape {
  studioAddress: string;
  homeAddress: string;
  dayLocations: Record<number, DayLocationKind>;
  /** Real date overrides keyed by YYYY-MM-DD (Phoenix date). */
  dateLocations: Record<string, DayLocationKind>;
}

/** Resolves whether a given Phoenix date (`YYYY-MM-DD`) is at Studio or Home Studio. Real date override wins over weekday default. */
export function locationForDate(schedule: Pick<LocationScheduleShape, "dayLocations" | "dateLocations">, dayKey: string | undefined): DayLocationKind {
  if (!dayKey) return "studio";
  const exact = schedule.dateLocations[dayKey];
  if (exact === "home" || exact === "studio") return exact;
  const weekday = new Date(`${dayKey}T12:00:00Z`).getUTCDay();
  return schedule.dayLocations[weekday] ?? "studio";
}
