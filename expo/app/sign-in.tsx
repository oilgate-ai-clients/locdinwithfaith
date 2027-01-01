import * as Linking from "expo-linking";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, type TextInputInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Problem } from "@/components/admin";
import { PillButton, ScreenTitle } from "@/components/brand";
import { GoogleButton } from "@/components/google-button";
import { SegmentedControl } from "@/components/native";
import { TopBar } from "@/components/top-bar";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { readGoogleSignInOn } from "@/lib/api";
import { GOOGLE_OFF, useAuth } from "@/lib/auth";
import { cleanCode, codeLooksComplete, emailLooksRight, stripAuthCallbackParams } from "@/lib/auth-link";
import { readable } from "@/lib/layout";

// In Quick view Google returns to this screen inside its own small window; this hands the result back and closes it.
WebBrowser.maybeCompleteAuthSession();

type Doing = "google" | "send" | "code" | "password" | "link";

function plain(error: unknown, doing: Doing | "create"): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message === GOOGLE_OFF) return "Google sign-in is not open yet. Use a code by email instead.";
  if (message.includes("invalid login")) return "That email and password do not match an account.";
  if (message.includes("not confirmed")) return "Confirm your email from the message we sent you, then sign in.";
  if (message.includes("already registered")) return "There is already an account with that email. Sign in instead.";
  if (message.includes("rate") || message.includes("seconds")) return "Too many tries. Wait a few minutes, then try again.";
  if (doing === "code") return "That code is not right, or it has run out. Check it, or send a new one.";
  if (doing === "link") return "That sign-in link has run out or was already used. Send a new one below.";
  if (doing === "send") return "The sign-in email could not be sent. Check your connection and try again.";
  if (doing === "google") return "Google could not sign you in. Try again, or use a code by email.";
  if (message.includes("password")) return "Choose a longer password: at least 8 characters.";
  return doing === "create" ? "Your account could not be created. Check your connection and try again." : "You could not be signed in. Check your connection and try again.";
}

function Divider({ label }: { label: string }) {
  return (
    <View className="flex-row items-center gap-item">
      <View className="h-hairline flex-1 bg-foreground/20" />
      <Text className="font-body-medium text-[13px] leading-[18px] text-muted-foreground">{label}</Text>
      <View className="h-hairline flex-1 bg-foreground/20" />
    </View>
  );
}

function TextAction({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} className="min-h-[44px] items-center justify-center active:opacity-60">
      <Text className="font-body-medium text-[15px] leading-[21px] text-primary">{label}</Text>
    </Pressable>
  );
}

export default function SignInScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const insets = useSafeAreaInsets();
  const auth = useAuth();
  const { finishLink } = auth;
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | undefined>();
  const [withPassword, setWithPassword] = useState(params.mode === "up");
  const [mode, setMode] = useState<"in" | "up">(params.mode === "up" ? "up" : "in");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<Doing | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [invalidField, setInvalidField] = useState<"code" | "email" | "password" | undefined>();
  const [confirm, setConfirm] = useState(false);
  const codeRef = useRef<TextInputInstance>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);

  // An emailed sign-in link opens the app on this screen with the sign-in in its address.
  const url = Linking.useURL();
  const finished = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!url || finished.current === url) return;
    finished.current = url;
    const clearWebCallbackParams = () => {
      if (Platform.OS !== "web") return;
      const webGlobal = globalThis as unknown as {
        location?: { href?: string };
        history?: {
          state?: unknown;
          replaceState?: (data: unknown, unused: string, url?: string | null) => void;
        };
      };
      const current = webGlobal.location?.href;
      if (!current || typeof webGlobal.history?.replaceState !== "function") return;
      const cleaned = stripAuthCallbackParams(current);
      if (cleaned !== current) {
        const next = new URL(cleaned);
        webGlobal.history.replaceState(webGlobal.history.state, "", `${next.pathname}${next.search}${next.hash}`);
      }
    };
    finishLink(url)
      .then((signedIn) => {
        clearWebCallbackParams();
        if (signedIn) router.replace("/account");
      })
      .catch((error) => {
        clearWebCallbackParams();
        setProblem(plain(error, "link"));
      });
  }, [url, finishLink]);

  // Asked ahead of the tap, so Google's window opens straight from it.
  useEffect(() => {
    readGoogleSignInOn().catch(() => undefined);
  }, []);

  if (!auth.loading && auth.session) return <Redirect href="/account" />;

  async function run(doing: Doing, work: () => Promise<void>, failing: Doing | "create" = doing) {
    setBusy(doing);
    setProblem(undefined);
    setInvalidField(undefined);
    try {
      await work();
    } catch (error) {
      setProblem(plain(error, failing));
      if (doing === "code") {
        setInvalidField("code");
        codeRef.current?.focus();
      }
    } finally {
      setBusy(undefined);
    }
  }

  const google = () =>
    run("google", async () => {
      if (await auth.signInWithGoogle()) router.replace("/account");
    });

  function send() {
    if (!emailLooksRight(email)) {
      setInvalidField("email");
      setProblem("Enter your email address.");
      emailRef.current?.focus();
      return;
    }
    const to = email.trim();
    run("send", async () => {
      await auth.sendCode(to);
      setCode("");
      setSentTo(to);
    });
  }

  function verify() {
    if (!sentTo) return;
    if (!codeLooksComplete(code)) {
      setInvalidField("code");
      setProblem("Enter the code from the email: 6 digits.");
      codeRef.current?.focus();
      return;
    }
    run("code", async () => {
      await auth.verifyCode(sentTo, cleanCode(code));
      router.replace("/account");
    });
  }

  function submitPassword() {
    if (!emailLooksRight(email)) {
      setInvalidField("email");
      setProblem("Enter your email address.");
      emailRef.current?.focus();
      return;
    }
    if (password.length < 8) {
      setInvalidField("password");
      setProblem("Enter a password of at least 8 characters.");
      passwordRef.current?.focus();
      return;
    }
    const to = email.trim();
    run(
      "password",
      async () => {
        if (mode === "in") {
          await auth.signIn(to, password);
          router.replace("/account");
        } else if (await auth.signUp(to, password)) {
          setConfirm(true);
          setMode("in");
        } else {
          router.replace("/account");
        }
      },
      mode === "in" ? "password" : "create",
    );
  }

  const working = busy !== undefined;
  const codeInvalid = invalidField === "code";
  const emailInvalid = invalidField === "email";
  const passwordInvalid = invalidField === "password";
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <TopBar back />
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[readable, { paddingHorizontal: 20, paddingBottom: insets.bottom + 32, gap: 16 }]}>
        <ScreenTitle detail="See your appointments, rebook in a tap and keep your details up to date.">Sign in</ScreenTitle>

        {sentTo ? (
          <View className="gap-item">
            <Text className="font-body-medium text-[15px] leading-[21px] text-foreground">
              We emailed {sentTo}. Enter the code from that email, or open the link in it on this phone.
            </Text>
            <View className="gap-inline">
              <Text className="font-body-medium text-[13px] leading-[18px] text-muted-foreground">Code from the email</Text>
              <Input
                ref={codeRef}
                accessibilityLabel="Code from the email"
                aria-invalid={codeInvalid}
                value={code}
                onChangeText={(next) => {
                  setCode(cleanCode(next));
                  if (invalidField === "code") setInvalidField(undefined);
                }}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                maxLength={10}
                onSubmitEditing={verify}
                className={codeInvalid ? "border-primary" : undefined}
              />
            </View>
            <Problem>{problem}</Problem>
            <PillButton label={busy === "code" ? "One moment…" : "Sign in"} disabled={working} onPress={verify} />
            <TextAction label={busy === "send" ? "Sending…" : "Send a new code"} disabled={working} onPress={send} />
            <TextAction
              label="Use a different email"
              disabled={working}
              onPress={() => {
                setSentTo(undefined);
                setProblem(undefined);
                setInvalidField(undefined);
              }}
            />
          </View>
        ) : (
          <>
            <GoogleButton disabled={working} onPress={google} />
            <Divider label="or" />
            <View className="gap-item">
              <View className="gap-inline">
                <Text className="font-body-medium text-[13px] leading-[18px] text-muted-foreground">Email</Text>
                <Input
                  ref={emailRef}
                  accessibilityLabel="Email"
                  aria-invalid={emailInvalid}
                  value={email}
                  onChangeText={(next) => {
                    setEmail(next);
                    if (invalidField === "email") setInvalidField(undefined);
                  }}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  textContentType="emailAddress"
                  onSubmitEditing={withPassword ? undefined : send}
                  className={emailInvalid ? "border-primary" : undefined}
                />
              </View>
              {withPassword ? null : <Problem>{problem}</Problem>}
            </View>
            {withPassword ? (
              <View className="gap-item">
                <SegmentedControl
                  options={[
                    { label: "Sign in", value: "in" },
                    { label: "Create account", value: "up" },
                  ]}
                  value={mode}
                  onChange={(next) => {
                    setMode(next);
                    setProblem(undefined);
                    setInvalidField(undefined);
                  }}
                />
                {confirm ? <Text className="font-body-medium text-[15px] leading-[21px] text-foreground">Check your email and confirm your account, then sign in here.</Text> : null}
                <View className="gap-inline">
                  <Text className="font-body-medium text-[13px] leading-[18px] text-muted-foreground">Password</Text>
                  <View className="relative justify-center">
                    <Input
                      ref={passwordRef}
                      accessibilityLabel="Password"
                      aria-invalid={passwordInvalid}
                      value={password}
                      onChangeText={(next) => {
                        setPassword(next);
                        if (invalidField === "password") setInvalidField(undefined);
                      }}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      autoComplete={mode === "in" ? "current-password" : "new-password"}
                      textContentType={mode === "in" ? "password" : "newPassword"}
                      onSubmitEditing={submitPassword}
                      className={passwordInvalid ? "border-primary pr-[68px]" : "pr-[68px]"}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                      onPress={() => setShowPassword((prev) => !prev)}
                      className="absolute right-0 min-h-[44px] min-w-[56px] items-center justify-center px-3 active:opacity-60"
                    >
                      <Text className="font-body-medium text-[13px] text-primary">{showPassword ? "Hide" : "Show"}</Text>
                    </Pressable>
                  </View>
                </View>
                <Problem>{problem}</Problem>
                <PillButton label={busy === "password" ? "One moment…" : mode === "in" ? "Sign in with password" : "Create account"} disabled={working} onPress={submitPassword} />
              </View>
            ) : (
              <PillButton label={busy === "send" ? "Sending…" : "Email me a code"} disabled={working} onPress={send} />
            )}
            <TextAction
              label={withPassword ? "Email me a code instead" : "Use a password instead"}
              disabled={working}
              onPress={() => {
                setWithPassword(!withPassword);
                setProblem(undefined);
                setInvalidField(undefined);
              }}
            />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
