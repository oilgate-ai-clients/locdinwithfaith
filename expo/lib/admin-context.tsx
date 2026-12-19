import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";

import { deleteBooking, readAllBookings, readProfiles, readSettings, saveSettings, updateBooking } from "./api";
import type { Outcome, Outcomes } from "./bookings";
import type { BookingRow, ProfileRow } from "./db";
import { parseJson } from "./studio";
import { SETTING, useStudio } from "./studio-context";
import { useLoad } from "./use-load";

type BookingPatch = Parameters<typeof updateBooking>[1];

interface Admin {
  loading: boolean;
  failed: boolean;
  reload: () => void;
  bookings: BookingRow[];
  profiles: ProfileRow[];
  /** Every studio setting, private ones included. */
  settings: Record<string, string>;
  outcomes: Outcomes;
  patchBooking: (id: string, patch: BookingPatch) => Promise<void>;
  removeBooking: (id: string) => Promise<void>;
  /** Records how a visit ended, or clears it with `undefined`. */
  setOutcome: (id: string, outcome: Outcome | undefined) => Promise<void>;
  saveSetting: (values: Record<string, string>) => Promise<void>;
}

const AdminContext = createContext<Admin | undefined>(undefined);

export function AdminProvider({ children }: { children: ReactNode }) {
  const studio = useStudio();
  const { data, loading, failed, reload, setData } = useLoad(async () => {
    const [bookings, profiles, settings] = await Promise.all([readAllBookings(), readProfiles(), readSettings()]);
    return { bookings, profiles, settings };
  }, []);

  const saveSetting = useCallback(
    async (values: Record<string, string>) => {
      await saveSettings(values);
      if (data) setData({ ...data, settings: { ...data.settings, ...values } });
      studio.reload();
    },
    [data, setData, studio],
  );

  const value = useMemo<Admin>(() => {
    const settings = data?.settings ?? {};
    const outcomes = parseJson<Outcomes>(settings[SETTING.outcomes], {});
    return {
      loading,
      failed,
      reload,
      bookings: data?.bookings ?? [],
      profiles: data?.profiles ?? [],
      settings,
      outcomes,
      async patchBooking(id, patch) {
        await updateBooking(id, patch);
        if (data) setData({ ...data, bookings: data.bookings.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
      },
      async removeBooking(id) {
        await deleteBooking(id);
        if (data) setData({ ...data, bookings: data.bookings.filter((b) => b.id !== id) });
      },
      async setOutcome(id, outcome) {
        const next: Outcomes = { ...outcomes };
        if (outcome) next[id] = { outcome, at: new Date().toISOString() };
        else delete next[id];
        await saveSetting({ [SETTING.outcomes]: JSON.stringify(next) });
      },
      saveSetting,
    };
  }, [data, loading, failed, reload, setData, saveSetting]);

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function useAdmin(): Admin {
  const admin = useContext(AdminContext);
  if (!admin) throw new Error("useAdmin needs AdminProvider");
  return admin;
}
