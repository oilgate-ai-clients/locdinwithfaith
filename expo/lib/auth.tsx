import type { Session } from "@supabase/supabase-js";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";

import {
  buildOgIdAuthorizeUrl,
  exchangeOgIdPkceCode,
  exchangeOgIdTokenForStudioSession,
  parseOgIdCallbackUrl,
  readGoogleSignInOn,
  readIsAdmin,
  signInOgIdWithPassword,
} from "./api";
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
  /** Signs in a verified OG-ID crew:owner via OAuth PKCE and exchanges for a studio admin session. */
  signInWithOgId: () => Promise<boolean>;
  /** Signs in a verified OG-ID crew:owner with OG-ID email/password and exchanges for a studio admin session. */
  signInWithOgIdPassword: (email: string, password: string) => Promise<void>;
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

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64URL_ALPHABET[(triplet >> 18) & 0x3f];
    out += BASE64URL_ALPHABET[(triplet >> 12) & 0x3f];
    if (hasB1) out += BASE64URL_ALPHABET[(triplet >> 6) & 0x3f];
    if (hasB2) out += BASE64URL_ALPHABET[triplet & 0x3f];
  }
  return out;
}

async function createPkcePair(): Promise<{ codeVerifier: string; codeChallenge: string }> {
  const randomBytes = await Crypto.getRandomBytesAsync(32);
  const codeVerifier = bytesToBase64Url(randomBytes);
  const digestBase64 = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, codeVerifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  const codeChallenge = digestBase64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return { codeVerifier, codeChallenge };
}

async function establishOgIdStudioSession(ogIdAccessToken: string): Promise<void> {
  const exchanged = await exchangeOgIdTokenForStudioSession(ogIdAccessToken);
  const { error } = await db().auth.verifyOtp({
    token_hash: exchanged.tokenHash,
    type: exchanged.type,
  });
  if (error) throw error;
}

async function signInWithOgId(): Promise<boolean> {
  const redirectTo = returnAddress();
  const { codeVerifier, codeChallenge } = await createPkcePair();
  const authorizeUrl = buildOgIdAuthorizeUrl({ redirectTo, codeChallenge });
  const result = await WebBrowser.openAuthSessionAsync(authorizeUrl, redirectTo);
  if (result.type !== "success") return false;
  const callback = parseOgIdCallbackUrl(result.url);
  if (!callback.ok) throw new Error(callback.code);
  const ogIdAccessToken = await exchangeOgIdPkceCode(callback.code, codeVerifier);
  await establishOgIdStudioSession(ogIdAccessToken);
  return true;
}

async function signInWithOgIdPassword(email: string, password: string): Promise<void> {
  const ogIdAccessToken = await signInOgIdWithPassword(email, password);
  await establishOgIdStudioSession(ogIdAccessToken);
}

const AuthContext = createContext<Auth | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const available = useSyncExternalStore(subscribeDb, dbReady, dbReady);
  const [session, setSession] = useState<Session | null>(null);
  const [sessionKnown, setSessionKnown] = useState(false);
  const [admin, setAdmin] = useState<{ sessionKey: string; value: boolean } | undefined>();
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
  const sessionKey = userId ? `${userId}:${session?.access_token ?? ""}` : undefined;
  useEffect(() => {
    if (!sessionKey) {
      setAdmin(undefined);
      return;
    }
    let live = true;
    const epoch = authEpochRef.current;
    readIsAdmin()
      .then((value) => {
        if (!live || authEpochRef.current !== epoch || signOutInFlightRef.current) return;
        setAdmin({ sessionKey, value });
      })
      .catch(() => {
        if (!live || authEpochRef.current !== epoch || signOutInFlightRef.current) return;
        setAdmin({ sessionKey, value: false });
      });
    return () => {
      live = false;
    };
  }, [sessionKey]);

  const value = useMemo<Auth>(() => {
    const adminKnown = !sessionKey || admin?.sessionKey === sessionKey;
    return {
      available,
      loading: available && (!sessionKnown || !adminKnown),
      session,
      email: session?.user.email ?? "",
      isAdmin: Boolean(sessionKey && admin?.sessionKey === sessionKey && admin.value),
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
      signInWithOgId,
      signInWithOgIdPassword,
      finishLink,
    };
  }, [available, sessionKnown, session, sessionKey, admin]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth needs AuthProvider");
  return auth;
}
