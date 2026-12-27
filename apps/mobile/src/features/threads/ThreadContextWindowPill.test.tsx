// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const dismissMock = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  Keyboard: { dismiss: dismissMock },
  StyleSheet: { flatten: (style: unknown) => style ?? {} },
  View: (props: Record<string, unknown>) =>
    createElement("div", { className: props.className }, props.children as ReactNode),
  Pressable: (props: Record<string, unknown> & { onPress?: () => void }) =>
    createElement(
      "button",
      {
        type: "button",
        "data-testid": props.testID,
        "aria-label": props.accessibilityLabel,
        onClick: props.onPress,
      },
      props.children as ReactNode,
    ),
}));

vi.mock("react-native-svg", () => ({
  default: (props: { children?: ReactNode }) => createElement("svg", null, props.children),
  Circle: () => createElement("circle"),
}));

vi.mock("../layout/useAndroidPhone", () => ({ useAndroidPhone: () => false }));

vi.mock("uniwind", () => ({
  useResolveClassNames: () => ({ color: "#3b82f6" }),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { children?: ReactNode }) => createElement("span", null, props.children),
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string }) => createElement("span", { "data-symbol": props.name }),
}));

import { ThreadContextWindowPill } from "./ThreadContextWindowPill";

it("renders fallback label when context window is null and opens analytics on press", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  dismissMock.mockClear();
  const onPress = vi.fn();

  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ThreadContextWindowPill contextWindow={null} subagentCount={0} onPress={onPress} />,
    ),
  );

  const button = container.querySelector('[data-testid="thread-context-window-pill"]');
  expect(button).not.toBeNull();
  expect(button?.textContent).toContain("Token analytics");

  await act(async () => {
    (button as HTMLButtonElement).click();
  });
  expect(dismissMock).toHaveBeenCalledTimes(1);
  expect(onPress).toHaveBeenCalledTimes(1);

  act(() => root.unmount());
});

it("renders live context usage and subagent badge when available", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const snapshot: ContextWindowSnapshot = {
    usedTokens: 150_000,
    maxTokens: 200_000,
    remainingTokens: 50_000,
    usedPercentage: 75,
    remainingPercentage: 25,
    autoCompactThreshold: null,
    updatedAt: "2026-12-22T10:00:00.000Z",
  };

  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ThreadContextWindowPill contextWindow={snapshot} subagentCount={3} onPress={vi.fn()} />,
    ),
  );

  const button = container.querySelector('[data-testid="thread-context-window-pill"]');
  expect(button?.textContent).toContain("Context ·");
  expect(button?.textContent).toContain("+3");

  act(() => root.unmount());
});
