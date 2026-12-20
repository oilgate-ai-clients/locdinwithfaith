import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Field, Problem } from "@/components/admin";
import { PillButton, ScreenTitle } from "@/components/brand";
import { GoogleButton } from "@/components/google-button";
import { SegmentedControl } from "@/components/native";
import { TopBar } from "@/components/top-bar";
import { Text } from "@/components/ui/Text";
import { readGoogleSignInOn } from "@/lib/api";
import { GOOGLE_OFF, useAuth } from "@/lib/auth";
import { cleanCode, codeLooksComplete, emailLooksRight } from "@/lib/auth-link";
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
  const [busy, setBusy] = useState<Doing | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [confirm, setConfirm] = useState(false);

  // An emailed sign-in link opens the app on this screen with the sign-in in its address.
  const url = Linking.useURL();
  const finished = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!url || finished.current === url) return;
    finished.current = url;
    finishLink(url)
      .then((signedIn) => signedIn && router.replace("/account"))
      .catch((error) => setProblem(plain(error, "link")));
  }, [url, finishLink]);

  // Asked ahead of the tap, so Google's window opens straight from it.
  useEffect(() => {
    readGoogleSignInOn().catch(() => undefined);
  }, []);

  async function run(doing: Doing, work: () => Promise<void>, failing: Doing | "create" = doing) {
    setBusy(doing);
    setProblem(undefined);
    try {
      await work();
    } catch (error) {
      setProblem(plain(error, failing));
    } finally {
      setBusy(undefined);
    }
  }

  const google = () =>
    run("google", async () => {
      if (await auth.signInWithGoogle()) router.replace("/account");
    });

  function send() {
    if (!emailLooksRight(email)) return setProblem("Enter your email address.");
    const to = email.trim();
    run("send", async () => {
      await auth.sendCode(to);
      setCode("");
      setSentTo(to);
    });
  }

  function verify() {
    if (!sentTo) return;
    if (!codeLooksComplete(code)) return setProblem("Enter the code from the email: 6 digits.");
    run("code", async () => {
      await auth.verifyCode(sentTo, cleanCode(code));
      router.replace("/account");
    });
  }

  function submitPassword() {
    if (!emailLooksRight(email)) return setProblem("Enter your email address.");
    if (password.length < 8) return setProblem("Enter a password of at least 8 characters.");
    run(
      "password",
      async () => {
        if (mode === "in") {
          await auth.signIn(email, password);
          router.replace("/account");
        } else if (await auth.signUp(email, password)) {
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
            <Field label="Code from the email" value={code} onChangeText={(next) => setCode(cleanCode(next))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={10} onSubmitEditing={verify} />
            <Problem>{problem}</Problem>
            <PillButton label={busy === "code" ? "One moment…" : "Sign in"} disabled={working} onPress={verify} />
            <TextAction label={busy === "send" ? "Sending…" : "Send a new code"} disabled={working} onPress={send} />
            <TextAction
              label="Use a different email"
              disabled={working}
              onPress={() => {
                setSentTo(undefined);
                setProblem(undefined);
              }}
            />
          </View>
        ) : (
          <>
            <GoogleButton disabled={working} onPress={google} />
            <Divider label="or" />
            <View className="gap-item">
              <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" onSubmitEditing={withPassword ? undefined : send} />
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
                  }}
                />
                {confirm ? <Text className="font-body-medium text-[15px] leading-[21px] text-foreground">Check your email and confirm your account, then sign in here.</Text> : null}
                <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete={mode === "in" ? "current-password" : "new-password"} textContentType={mode === "in" ? "password" : "newPassword"} onSubmitEditing={submitPassword} />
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
              }}
            />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
