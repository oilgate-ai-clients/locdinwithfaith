// Whether a booking counts as a completed visit, judged the same way the app does: Faith's saved outcome for the
// booking wins, then the booking's own status. A date in the past is never proof the service happened.
// Pure: no network, no Deno or Node APIs, so the edge functions and the app's unit tests share it.

export function completedVisit(booking: { id: string; status: string | null }, outcomesJson: string | null | undefined): boolean {
  let outcome: unknown;
  try {
    const saved = JSON.parse(outcomesJson ?? "{}") as Record<string, { outcome?: unknown } | undefined>;
    outcome = saved?.[booking.id]?.outcome;
  } catch {
    outcome = undefined;
  }
  if (outcome === "completed") return true;
  if (outcome === "cancelled" || outcome === "no_show") return false;
  return booking.status === "completed";
}
