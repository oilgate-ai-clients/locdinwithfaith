import type { ServiceKey } from "./catalog";

// Faith's own photographs, bundled with the app.
export const photos = {
  hero: require("../assets/photos/hero-locs.webp"),
  portrait: require("../assets/photos/portrait.webp"),
  avatar: require("../assets/photos/avatar.webp"),
  retwist: require("../assets/photos/retwist-style.webp"),
  client: require("../assets/photos/happy-client-locs.webp"),
  detail: require("../assets/photos/loc-detail.webp"),
  atWork: require("../assets/photos/faith-at-work.webp"),
  styled: require("../assets/photos/styled-locs.webp"),
} as const;

export const servicePhoto: Record<string, number | undefined> = {
  retwist: photos.retwist,
  all3: photos.client,
  reattach: photos.detail,
  fullhead: photos.styled,
  treatment: photos.hero,
  mobile: photos.atWork,
};

export interface GalleryItem {
  id: string;
  /** A bundled photograph, or the address of one Faith uploaded. */
  source: number | { uri: string };
  /** Width over height of the original photo. */
  aspect: number;
  caption: string;
  /** Service booking opens with: a service key, "mobile", or "" for none. */
  book: string;
  bookLabel: string;
  /** This photo's own Instagram post; the business profile when left out. */
  instagram?: string;
}

export const gallery: GalleryItem[] = [
  { id: "retwist", source: photos.retwist, aspect: 473 / 840, caption: "Retwist + Style", book: "retwist", bookLabel: "Book Retwist + Style" },
  { id: "styled", source: photos.styled, aspect: 619 / 616, caption: "Styled locs", book: "retwist", bookLabel: "Book Retwist + Style" },
  { id: "client", source: photos.client, aspect: 506 / 900, caption: "All 3 package", book: "all3", bookLabel: "Book All 3" },
  { id: "detail", source: photos.detail, aspect: 507 / 576, caption: "Loc detail", book: "reattach", bookLabel: "Book Reattachments" },
  // No service or visit location is implied by this photo: the customer chooses Studio or Mobile in booking.
  { id: "atwork", source: photos.atWork, aspect: 506 / 639, caption: "Faith at work", book: "", bookLabel: "Book with Faith" },
  { id: "hero", source: photos.hero, aspect: 619 / 730, caption: "Fresh locs", book: "retwist", bookLabel: "Book Retwist + Style" },
];
