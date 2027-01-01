import type { Session } from "@supabase/supabase-js";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";

import { readGoogleSignInOn, readIsAdmin } from "./api";
import {
  broadcastSignOutClosure,
  clearAuthStorageFallback,
  SIGNOUT_TIMEOUT_MS,
  subscribeWebAuthClosure,
} from "./auth-closure";
import { readAuthLink } from "./auth-link";
import { db, dbReady, subscribeDb } from "./db";

interface Auth {
  /** Sign-in is open: the studio database is connected. */
  available: boolean;
  /** Still finding out who is signed in. */
  loading: boolean;
  session: Session | null;
  email: string;
  /** Verified against the studio's admin list by the database itself. */
  isAdmin: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** Returns true when the account still has to be confirmed from the email Supabase sends. */
  signUp: (email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  /** Emails a one-time code and sign-in link; a first-time email gets its account made on the way. */
  sendCode: (email: string) => Promise<void>;
  verifyCode: (email: string, code: string) => Promise<void>;
  /** Returns false when the person closed Google's window. Throws GOOGLE_OFF when the studio has not switched it on. */
  signInWithGoogle: () => Promise<boolean>;
  /** Finishes a sign-in from the address an emailed link or Google came back on. False when it carries none. */
  finishLink: (url: string) => Promise<boolean>;
}

export const GOOGLE_OFF = "google_off";

/** Where an emailed link and Google come back to: the Sign in screen, in the app on a phone and in Quick view. */
function returnAddress(): string {
  return Linking.createURL("/sign-in");
}

async function sendCode(email: string): Promise<void> {
  const { error } = await db().auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true, emailRedirectTo: returnAddress() } });
  if (error) throw error;
}

async function verifyCode(email: string, code: string): Promise<void> {
  const { error } = await db().auth.verifyOtp({ email: email.trim(), token: code, type: "email" });
  if (error) throw error;
}

export async function finishLink(url: string): Promise<boolean> {
  const link = readAuthLink(url);
  if (link.kind === "none") return false;
  if (link.kind === "problem") throw new Error(link.code);
  const { error } =
    link.kind === "hash"
      ? await db().auth.verifyOtp({ token_hash: link.tokenHash, type: link.type })
      : await db().auth.exchangeCodeForSession(link.code);
  if (error) throw error;
  return true;
}

async function signInWithGoogle(): Promise<boolean> {
  if (!(await readGoogleSignInOn())) throw new Error(GOOGLE_OFF);
  const redirectTo = returnAddress();
  const { data, error } = await db().auth.signInWithOAuth({ provider: "google", options: { redirectTo, skipBrowserRedirect: true } });
  if (error) throw error;
  if (!data.url) throw new Error(GOOGLE_OFF);
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== "success") return false;
  return finishLink(result.url);
}

const AuthContext = createContext<Auth | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const available = useSyncExternalStore(subscribeDb, dbReady, dbReady);
  const [session, setSession] = useState<Session | null>(null);
  const [sessionKnown, setSessionKnown] = useState(false);
  const [admin, setAdmin] = useState<{ userId: string; value: boolean } | undefined>();
  const authEpochRef = useRef(0);
  const signOutInFlightRef = useRef(false);

  useEffect(() => {
    if (!available) return;
    let live = true;
    const epoch = authEpochRef.current;
    db()
      .auth.getSession()
      .then(({ data }) => {
        if (!live || authEpochRef.current !== epoch || signOutInFlightRef.current) return;
        setSession(data.session);
        setSessionKnown(true);
      })
      .catch(() => {
        if (!live || authEpochRef.current !== epoch || signOutInFlightRef.current) return;
        setSessionKnown(true);
      });
    const { data } = db().auth.onAuthStateChange((event, next) => {
      if (event === "SIGNED_OUT") {
        authEpochRef.current += 1;
        setSession(null);
        setAdmin(undefined);
        setSessionKnown(true);
        return;
      }
      if (signOutInFlightRef.current) return;
      setSession(next);
      setSessionKnown(true);
    });
    const unsubscribeClosure = subscribeWebAuthClosure({
      onRemoteSignOut: () => {
        if (!live) return;
        authEpochRef.current += 1;
        setSession(null);
        setAdmin(undefined);
        setSessionKnown(true);
        void clearAuthStorageFallback();
      },
      onPageShowPersisted: () => {
        if (!live || signOutInFlightRef.current) return;
        const checkEpoch = authEpochRef.current;
        db()
          .auth.getSession()
          .then(({ data: nextData }) => {
            if (!live || authEpochRef.current !== checkEpoch || signOutInFlightRef.current) return;
            if (!nextData.session) {
              authEpochRef.current += 1;
              setSession(null);
              setAdmin(undefined);
            } else {
              setSession(nextData.session);
            }
            setSessionKnown(true);
          })
          .catch(() => {
            if (!live || authEpochRef.current !== checkEpoch) return;
            authEpochRef.current += 1;
            setSession(null);
            setAdmin(undefined);
            setSessionKnown(true);
          });
      },
    });
    return () => {
      live = false;
      unsubscribeClosure();
      data.subscription.unsubscribe();
    };
  }, [available]);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) {
      setAdmin(undefined);
      return;
    }
    let live = true;
    const epoch = authEpochRef.current;
    readIsAdmin()
      .then((value) => {
        if (!live || authEpochRef.current !== epoch || signOutInFlightRef.current) return;
        setAdmin({ userId, value });
      })
      .catch(() => {
        if (!live || authEpochRef.current !== epoch || signOutInFlightRef.current) return;
        setAdmin({ userId, value: false });
      });
    return () => {
      live = false;
    };
  }, [userId]);

  const value = useMemo<Auth>(() => {
    const adminKnown = !userId || admin?.userId === userId;
    return {
      available,
      loading: available && (!sessionKnown || !adminKnown),
      session,
      email: session?.user.email ?? "",
      isAdmin: Boolean(userId && admin?.userId === userId && admin.value),
      async signIn(email, password) {
        const { error } = await db().auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      },
      async signUp(email, password) {
        const { data, error } = await db().auth.signUp({ email: email.trim(), password });
        if (error) throw error;
        return !data.session;
      },
      async signOut() {
        authEpochRef.current += 1;
        signOutInFlightRef.current = true;
        setSession(null);
        setAdmin(undefined);
        setSessionKnown(true);
        broadcastSignOutClosure();
        try {
          await Promise.race([
            db()
              .auth.signOut()
              .catch(() => undefined),
            new Promise<void>((resolve) => setTimeout(resolve, SIGNOUT_TIMEOUT_MS)),
          ]);
        } catch {
          // still clear local storage below
        } finally {
          await clearAuthStorageFallback();
          signOutInFlightRef.current = false;
        }
      },
      sendCode,
      verifyCode,
      signInWithGoogle,
      finishLink,
    };
  }, [available, sessionKnown, session, userId, admin]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth needs AuthProvider");
  return auth;
}
