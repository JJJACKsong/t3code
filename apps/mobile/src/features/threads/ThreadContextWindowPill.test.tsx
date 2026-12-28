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

vi.mock("../../components/ComposerModelControl", () => ({
  useModelControlText: () => ({
    name: "Claude",
    model: "Opus",
    traits: null,
    accessibilityLabel: "Claude Opus",
    renderIcon: () => null,
  }),
}));

vi.mock("../../components/phone/PhoneText", () => ({
  PhoneText: (props: { children?: ReactNode; color?: string }) =>
    createElement("span", { "data-color": props.color }, props.children),
}));

vi.mock("../../components/phone/phoneTheme", () => ({
  tapHaptic: () => {},
  usePhoneColors: () => ({
    accent: "#000",
    onAccent: "#fff",
    raised: "#eee",
    text: "#111",
    textMuted: "#666",
    warning: "#b45309",
    danger: "#b91c1c",
  }),
}));

vi.mock("../../components/phone/PressMorph", () => ({
  PressMorph: (props: { children?: ReactNode; onPress?: () => void }) =>
    createElement("button", { type: "button", onClick: props.onPress }, props.children),
}));

import { ComposerChipRow } from "./phone/ComposerChips";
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

it("renders TPS on non-phone pill with and without context window", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const container = document.createElement("div");
  const root = createRoot(container);

  await act(async () =>
    root.render(
      <ThreadContextWindowPill
        contextWindow={null}
        tps={24.64}
        subagentCount={0}
        onPress={vi.fn()}
      />,
    ),
  );
  const pill = container.querySelector('[data-testid="thread-context-window-pill"]');
  expect(pill?.textContent).toContain("Token analytics");
  expect(pill?.textContent).toContain("24.6 TPS");

  act(() => root.unmount());
});

it("renders context percentage/total and TPS on phone ComposerChipRow, including TPS-only", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const onOpen = vi.fn();
  const snapshot: ContextWindowSnapshot = {
    usedTokens: 420_000,
    maxTokens: 1_000_000,
    remainingTokens: 580_000,
    usedPercentage: 42,
    remainingPercentage: 58,
    autoCompactThreshold: null,
    updatedAt: "2026-12-22T10:00:00.000Z",
  };

  const container = document.createElement("div");
  const root = createRoot(container);
  const renderRow = async (
    window: ContextWindowSnapshot | null,
    tps: number | null | undefined,
  ) => {
    await act(async () =>
      root.render(
        <ComposerChipRow
          model={
            {
              disabled: false,
              onPress: vi.fn(),
            } as never
          }
          context={{ window, tps, onOpen }}
          full={false}
        >
          {null}
        </ComposerChipRow>,
      ),
    );
    return container.querySelector('[data-testid="phone-context-tag"]') as HTMLButtonElement | null;
  };

  const both = await renderRow(snapshot, 20.4);
  expect(both?.textContent).toContain("42%/1M");
  expect(both?.textContent).toContain("20.4 TPS");
  expect(both?.getAttribute("aria-label")).toContain("20.4 TPS");

  const contextOnly = await renderRow(snapshot, null);
  expect(contextOnly?.textContent).toBe("42%/1M");

  const tpsOnly = await renderRow(null, 18.2);
  expect(tpsOnly).not.toBeNull();
  expect(tpsOnly?.textContent).toBe("18.2 TPS");
  expect(tpsOnly?.getAttribute("aria-label")).toBe("18.2 TPS");
  await act(async () => {
    tpsOnly?.click();
  });
  expect(onOpen).toHaveBeenCalledTimes(1);

  expect(await renderRow(null, null)).toBeNull();
  expect(await renderRow(null, Number.NaN)).toBeNull();

  act(() => root.unmount());
});
