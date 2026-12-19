// The app's places, read by both tab layouts so Quick view and the phones cannot drift apart.
export const tabs = [
  { name: "index", title: "Home", sf: { default: "house", selected: "house.fill" }, md: "home", web: "home" },
  { name: "services", title: "Services", sf: { default: "scissors", selected: "scissors" }, md: "content_cut", web: "content_cut" },
  { name: "gallery", title: "Gallery", sf: { default: "photo.on.rectangle", selected: "photo.fill.on.rectangle.fill" }, md: "photo_library", web: "photo_library" },
] as const;
