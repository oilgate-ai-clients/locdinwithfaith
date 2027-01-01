import type { ErrorBoundaryProps } from "expo-router";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { night, palette, space } from "@/lib/theme";

export interface ErrorFallbackProps {
  error?: Error;
  retry: () => void | Promise<void>;
}

/**
 * Shared pink-on-night recovery surface.
 * Uses direct theme constants and StyleSheet rules so it still renders cleanly
 * if NativeWind, fonts, or theme providers are what failed.
 */
export function ErrorFallback({ retry }: ErrorFallbackProps) {
  const handlePress = () => {
    void Promise.resolve(retry()).catch(() => undefined);
  };

  return (
    <View style={styles.container} accessibilityRole="alert">
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>
          Something went wrong
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry"
          onPress={handlePress}
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
        >
          <Text style={styles.buttonText}>Retry</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Expo Router ErrorBoundary export backed by the shared pink-on-night fallback. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return <ErrorFallback error={error} retry={retry} />;
}

export interface AppErrorBoundaryProps {
  children: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
  onRetry?: () => void;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

function normalizeError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (typeof error === "string" && error.length > 0) return new Error(error);
  return new Error("Unexpected render error");
}

/** Shared React class error boundary for wrapping provider shells and route trees. */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { error: normalizeError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(normalizeError(error), info);
  }

  handleRetry = () => {
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  render() {
    if (this.state.error) {
      return <ErrorFallback error={this.state.error} retry={this.handleRetry} />;
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: space.margin,
    backgroundColor: night.solid,
  },
  card: {
    width: "100%",
    maxWidth: 350,
    alignItems: "center",
    gap: space.margin,
    paddingHorizontal: 24,
    paddingVertical: 28,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255, 227, 238, 0.16)",
    backgroundColor: palette.dark.card,
  },
  heading: {
    color: night.ink,
    fontFamily: "Cormorant-SemiBold",
    fontSize: 28,
    lineHeight: 34,
    textAlign: "center",
  },
  button: {
    width: "100%",
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: night.pink,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  buttonText: {
    color: palette.dark.primaryForeground,
    fontFamily: "DMSans-SemiBold",
    fontSize: 16,
    lineHeight: 20,
    fontWeight: "600",
    textAlign: "center",
  },
});
