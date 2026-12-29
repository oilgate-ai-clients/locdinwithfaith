import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";

import { applyOutcomeChange, type BookingOutcomeFields } from "./admin-outcomes";
import { deleteBooking, readAllBookings, readProfiles, readSettings, saveClientProfileAdmin, saveSettings, updateBooking } from "./api";
import type { ClientPrefsMap, ClientRecord, Outcome, Outcomes } from "./bookings";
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
  clientPrefs: ClientPrefsMap;
  patchBooking: (id: string, patch: BookingPatch) => Promise<void>;
  removeBooking: (id: string) => Promise<void>;
  /** Records how a visit ended (or clears it with `undefined`), optimistically and persistently. */
  setOutcome: (id: string, outcome: Outcome | undefined, restore?: BookingOutcomeFields) => Promise<void>;
  /** Saves client email/SMS update toggles permanently (profile table + studio settings fallback). */
  saveClientPrefs: (client: ClientRecord, prefs: { emailUpdates: boolean; smsUpdates: boolean }) => Promise<void>;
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
      setData((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...values } } : prev));
      studio.reload();
    },
    [setData, studio],
  );

  const value = useMemo<Admin>(() => {
    const settings = data?.settings ?? {};
    const outcomes = parseJson<Outcomes>(settings[SETTING.outcomes], {});
    const clientPrefs = parseJson<ClientPrefsMap>(settings[SETTING.clientPrefs], {});

    return {
      loading,
      failed,
      reload,
      bookings: data?.bookings ?? [],
      profiles: data?.profiles ?? [],
      settings,
      outcomes,
      clientPrefs,
      async patchBooking(id, patch) {
        await updateBooking(id, patch);
        setData((prev) =>
          prev ? { ...prev, bookings: prev.bookings.map((b) => (b.id === id ? { ...b, ...patch } : b)) } : prev,
        );
      },
      async removeBooking(id) {
        await deleteBooking(id);
        setData((prev) =>
          prev ? { ...prev, bookings: prev.bookings.filter((b) => b.id !== id) } : prev,
        );
      },
      async setOutcome(id, outcome, restore) {
        const previousSettings = data?.settings[SETTING.outcomes];
        const previousBooking = data?.bookings.find((b) => b.id === id);
        await applyOutcomeChange({
          id,
          outcome,
          restore,
          settingKey: SETTING.outcomes,
          outcomes,
          previousSettings,
          previousBooking,
          setState: (updater) =>
            setData((prev) => {
              if (!prev) return prev;
              const next = updater({ bookings: prev.bookings, settings: prev.settings });
              return next ? { ...prev, bookings: next.bookings, settings: next.settings } : prev;
            }),
          persistBooking: updateBooking,
          persistSettings: saveSettings,
          onReload: studio.reload,
        });
      },
      async saveClientPrefs(client, prefs) {
        const now = new Date().toISOString();
        const nextPrefs: ClientPrefsMap = {
          ...clientPrefs,
          [client.key]: { emailUpdates: prefs.emailUpdates, smsUpdates: prefs.smsUpdates, updatedAt: now },
        };
        const serialized = JSON.stringify(nextPrefs);
        const previousPrefsRaw = data?.settings[SETTING.clientPrefs];

        setData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            settings: { ...prev.settings, [SETTING.clientPrefs]: serialized },
            profiles: client.userId
              ? prev.profiles.map((p) =>
                  p.user_id === client.userId
                    ? { ...p, email_updates_opt_in: prefs.emailUpdates, sms_updates_opt_in: prefs.smsUpdates }
                    : p,
                )
              : prev.profiles,
          };
        });

        try {
          await saveSettings({ [SETTING.clientPrefs]: serialized });
          if (client.userId) {
            await saveClientProfileAdmin(client.userId, {
              email_updates_opt_in: prefs.emailUpdates,
              sms_updates_opt_in: prefs.smsUpdates,
              sms_consent_at: prefs.smsUpdates ? now : null,
            }).catch(() => undefined);
          }
          studio.reload();
        } catch (err) {
          setData((prev) => {
            if (!prev) return prev;
            const restored = { ...prev.settings };
            if (previousPrefsRaw === undefined) delete restored[SETTING.clientPrefs];
            else restored[SETTING.clientPrefs] = previousPrefsRaw;
            return { ...prev, settings: restored };
          });
          throw err;
        }
      },
      saveSetting,
    };
  }, [data, loading, failed, reload, setData, saveSetting, studio]);

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function useAdmin(): Admin {
  const admin = useContext(AdminContext);
  if (!admin) throw new Error("useAdmin needs AdminProvider");
  return admin;
}
