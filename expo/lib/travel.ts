import { type LocationScheduleShape as LocationSchedule, locationForDate } from "./location-schedule";
import { type TravelTier, tierForSeconds } from "./pricing";

// Mobile-visit travel, kept honest and private:
// - The drive is estimated for a chosen date, because Faith works from her Main Studio or her Home Studio depending on
//   the date. No date, no estimate.
// - The Home Studio address is private. The browser never geocodes, routes from, shows or stores it. There is no
//   approved server route that computes a drive from it yet, so on a Home Studio date the estimate is withheld and
//   Faith confirms travel herself.
// - An estimate belongs to the exact date, origin and address it was computed for. Change any of them and it no
//   longer applies; a reply that arrives after such a change is dropped.
// - Only a computed drive sets the travel tier. A customer cannot pick a cheaper tier by hand.

export type TravelPlan =
  | { status: "needs_date" }
  | { status: "withheld"; reason: "home_studio_private" }
  | { status: "estimate_from"; origin: "studio"; query: string };

export function travelPlan(schedule: LocationSchedule, dayKey: string | undefined, publicStudioAddress: string): TravelPlan {
  if (!dayKey || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey) || Number.isNaN(Date.parse(`${dayKey}T12:00:00Z`))) return { status: "needs_date" };
  if (locationForDate(schedule, dayKey) === "home") return { status: "withheld", reason: "home_studio_private" };
  return { status: "estimate_from", origin: "studio", query: (schedule.studioAddress || publicStudioAddress).trim() };
}

/** What an estimate was computed for. It applies only while all three still match. */
export function estimateKey(dayKey: string | undefined, plan: TravelPlan, address: string): string {
  return [dayKey ?? "", plan.status === "estimate_from" ? `studio:${plan.query.toLowerCase()}` : plan.status, address.trim().toLowerCase()].join("|");
}

export type DriveEstimate =
  | { status: "idle" }
  | { status: "loading"; key: string }
  | { status: "done"; key: string; seconds: number }
  | { status: "failed"; key: string };

/** The tier to price with: only from a finished estimate for the current date, origin and address. */
export function tierFromEstimate(estimate: DriveEstimate, currentKey: string): TravelTier | undefined {
  return estimate.status === "done" && estimate.key === currentKey ? tierForSeconds(estimate.seconds) : undefined;
}

/** Whether a reply for `key` may still be applied (it is the latest request and nothing it depends on changed). */
export function replyStillCurrent(replyKey: string, replySeq: number, latestSeq: number, currentKey: string): boolean {
  return replySeq === latestSeq && replyKey === currentKey;
}

/** Strips any address-like detail from an error before it can reach the screen or a log. */
export function safeTravelError(): string {
  return "The drive could not be estimated right now. Faith will confirm the travel fee.";
}
