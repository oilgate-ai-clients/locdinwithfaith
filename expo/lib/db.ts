import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";

import type { Database } from "@/integrations/supabase/types";

// The one door to Faith's studio database: the generated client, with the shape of her tables laid over it.
export type Db = SupabaseClient<Database>;
type Tables = Database["public"]["Tables"];
export type BookingRow = Tables["bookings"]["Row"];
export type ProfileRow = Tables["client_profiles"]["Row"];
export type ClientPhotoRow = Tables["client_photos"]["Row"];
export type ReviewRow = Tables["reviews"]["Row"];
export type SiteImageRow = Tables["site_images"]["Row"];

let client: Db | undefined = supabase as unknown as Db;
const listeners = new Set<() => void>();

export function connectDb(next: Db) {
  client = next;
  listeners.forEach((l) => l());
}

export function dbReady(): boolean {
  return Boolean(client);
}

export function subscribeDb(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function db(): Db {
  if (!client) throw new Error("The studio database is not connected.");
  return client;
}
