import { describe, expect, it, mock } from "bun:test";
import React from "react";

mock.module("react-native", () => ({
  View: (props: Record<string, unknown>) => React.createElement("View", props),
  Text: (props: Record<string, unknown>) => React.createElement("Text", props),
  Pressable: (props: Record<string, unknown>) => React.createElement("Pressable", props),
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles,
    hairlineWidth: 1,
  },
  Platform: { OS: "web" },
  DynamicColorIOS: (v: unknown) => v,
}));

mock.module("@/lib/theme", () => ({
  night: { solid: "#000000", clear: "rgba(0,0,0,0)", veil: "rgba(0,0,0,0.55)", ink: "#FFFFFF", pink: "#FF6BB5" },
  palette: {
    dark: {
      card: "#1D151B",
      primaryForeground: "#000000",
    },
  },
  space: { inline: 4, stack: 8, item: 12, inset: 16, margin: 20, group: 32, pause: 48, hero: 96 },
}));

const { AppErrorBoundary, ErrorBoundary, ErrorFallback } = await import("./error-boundary");

type ElementNode = {
  type: unknown;
  props: Record<string, unknown>;
};

function collectElements(node: unknown, out: ElementNode[] = []): ElementNode[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, out);
    return out;
  }
  const el = node as ElementNode;
  if ("type" in el && "props" in el) {
    out.push(el);
    if (typeof el.type === "function") {
      const rendered = (el.type as (p: Record<string, unknown>) => unknown)(el.props);
      collectElements(rendered, out);
    } else if (el.props?.children !== undefined) {
      collectElements(el.props.children, out);
    }
  }
  return out;
}

function collectText(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) collectText(item, out);
    return out;
  }
  const el = node as ElementNode;
  if (typeof el.type === "function") {
    collectText((el.type as (p: Record<string, unknown>) => unknown)(el.props), out);
  } else if (el.props?.children !== undefined) {
    collectText(el.props.children, out);
  }
  return out;
}

describe("ErrorBoundary and AppErrorBoundary", () => {
  it("renders pink-on-night fallback with Retry button and no raw error message or stack", () => {
    let retried = 0;
    const retry = async () => {
      retried += 1;
    };
    const boom = new Error("SECRET_INTERNAL_STACK_LEAK");

    const tree = ErrorBoundary({ error: boom, retry });
    const texts = collectText(tree);
    expect(texts).toContain("Something went wrong");
    expect(texts).toContain("Retry");
    expect(texts.join(" ")).not.toContain("SECRET_INTERNAL_STACK_LEAK");

    const elements = collectElements(tree);
    const retryButton = elements.find((el) => el.props?.accessibilityRole === "button");
    expect(retryButton).toBeDefined();
    expect(typeof retryButton?.props?.onPress).toBe("function");

    (retryButton?.props?.onPress as () => void)();
    expect(retried).toBe(1);
  });

  it("AppErrorBoundary captures errors via getDerivedStateFromError and clears state on retry", () => {
    const onErrorCalls: Error[] = [];
    let onRetryCalls = 0;
    const child = React.createElement("Text", null, "Healthy screen");

    const boundary = new AppErrorBoundary({
      children: child,
      onError: (err) => onErrorCalls.push(err),
      onRetry: () => {
        onRetryCalls += 1;
      },
    });
    boundary.setState = (next: unknown) => {
      const patch = typeof next === "function" ? next(boundary.state, boundary.props) : next;
      boundary.state = { ...boundary.state, ...(patch as { error: Error | null }) };
    };

    // Initial healthy render returns children
    expect(boundary.render()).toBe(child);

    // Simulated thrown error transitions to fallback state
    const err = new Error("Render crash");
    boundary.state = AppErrorBoundary.getDerivedStateFromError(err);
    boundary.componentDidCatch(err, { componentStack: "\n    in BrokenTab" });
    expect(onErrorCalls.length).toBe(1);
    expect(onErrorCalls[0].message).toBe("Render crash");

    const fallbackTree = boundary.render();
    expect(collectText(fallbackTree)).toContain("Something went wrong");
    expect(collectText(fallbackTree)).toContain("Retry");
    expect(collectText(fallbackTree).join(" ")).not.toContain("Render crash");

    // Pressing Retry clears error state, invokes onRetry, and restores children
    const retryBtn = collectElements(fallbackTree).find((el) => el.props?.accessibilityRole === "button");
    (retryBtn?.props?.onPress as () => void)();
    expect(boundary.state.error).toBeNull();
    expect(onRetryCalls).toBe(1);
    expect(boundary.render()).toBe(child);
  });

  it("ErrorFallback uses pink-on-night tokens and >=44px button height", () => {
    const tree = ErrorFallback({ retry: () => undefined });
    const elements = collectElements(tree);
    const alertView = elements.find((el) => el.props?.accessibilityRole === "alert");
    expect((alertView?.props?.style as { backgroundColor?: string })?.backgroundColor).toBe("#000000");

    const retryBtn = elements.find((el) => el.props?.accessibilityRole === "button");
    const styleFn = retryBtn?.props?.style as (state: { pressed: boolean }) => Array<Record<string, unknown>>;
    const resolvedStyle = styleFn({ pressed: false })[0];
    expect(resolvedStyle.backgroundColor).toBe("#FF6BB5");
    expect(Number(resolvedStyle.minHeight)).toBeGreaterThanOrEqual(44);
  });
});
