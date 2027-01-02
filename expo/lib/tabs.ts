// The app's places, read by both tab layouts so Quick view and the phones cannot drift apart.
export const tabs = [
  { name: "index", title: "Home", sf: { default: "house", selected: "house.fill" }, md: "home", web: "home" },
  { name: "services", title: "Services", sf: { default: "scissors", selected: "scissors" }, md: "content_cut", web: "content_cut" },
  { name: "gallery", title: "Gallery", sf: { default: "photo.on.rectangle", selected: "photo.fill.on.rectangle.fill" }, md: "photo_library", web: "photo_library" },
] as const;

export type TabQueryRoute = "/" | "/services" | "/gallery" | "/book" | "/account" | "/about" | "/policies";

export function resolveTabQueryRoute(rawTab: string | string[] | undefined): TabQueryRoute | null {
  const first = Array.isArray(rawTab) ? rawTab[0] : rawTab;
  const normalized = (first ?? "").trim().toLowerCase();
  if (normalized === "services") return "/services";
  if (normalized === "gallery") return "/gallery";
  if (normalized === "home") return "/";
  if (normalized === "book") return "/book";
  if (normalized === "account") return "/account";
  if (normalized === "about") return "/about";
  if (normalized === "policies") return "/policies";
  return null;
}
