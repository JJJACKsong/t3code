// oxlint-disable t3code/no-mock-soup-in-tests -- Tests grouped mobile limits layout and navigation with minimal RN doubles in jsdom.
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { collectLimitPools, type LimitAccount, type LimitPool } from "@t3tools/shared/usageLimits";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useMessages } from "gt-react-native";
import type { MessageResolver } from "../../../i18n/messages";
import { buildPhoneLimitGroups, PhoneLimitPools } from "./PhoneLimitPools";

const state = vi.hoisted(() => ({
  showUsed: false,
  navigate: vi.fn(),
}));

const slot = vi.hoisted(
  () =>
    ({
      children,
      testID,
      style,
    }: {
      readonly children?: ReactNode;
      readonly testID?: string;
      readonly style?: unknown;
    }) =>
      createElement(
        "div",
        { "data-testid": testID, "data-style": JSON.stringify(style) },
        children,
      ),
);

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => state.showUsed,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: state.navigate }),
}));
vi.mock("react-native", () => ({
  StyleSheet: { hairlineWidth: 0.5 },
  View: slot,
}));
vi.mock("../../../components/phone/PhoneText", () => ({
  PhoneText: ({ children }: { readonly children?: ReactNode }) =>
    createElement("span", null, children),
}));
vi.mock("../../../components/phone/PressMorph", () => ({
  PressMorph: ({
    children,
    testID,
    backgroundColor,
    accessibilityLabel,
    onPress,
  }: {
    readonly children?: ReactNode;
    readonly testID?: string;
    readonly backgroundColor?: string;
    readonly accessibilityLabel?: string;
    readonly onPress: () => void;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        "data-testid": testID,
        "data-bg": backgroundColor,
        "aria-label": accessibilityLabel,
        onClick: onPress,
      },
      children,
    ),
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  usePhoneColors: () => ({
    surface: "#f5f5f5",
    card: "#ffffff",
    raised: "#e5e5e5",
    text: "#111111",
    textMuted: "#666666",
    primary: "#2563eb",
    onPrimary: "#ffffff",
    primaryText: "#2563eb",
    accent: "#dbeafe",
    onAccent: "#1e3a8a",
    tertiary: "#fef3c7",
    onTertiary: "#92400e",
    warning: "#d97706",
    danger: "#dc2626",
    added: "#059669",
    scrim: "rgba(0,0,0,0.45)",
    shadow: "0 2px 8px rgba(0,0,0,0.1)",
  }),
}));
vi.mock("../../../components/ProviderIcon", () => ({
  ProviderIcon: ({ provider }: { readonly provider: string }) =>
    createElement("span", { "data-provider-icon": provider }),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../../state/preferences", () => ({
  usageLimitsShowUsedAtom: "showUsed",
}));

const NOW = Date.parse("2027-01-01T12:00:00.000Z");
function readGroupsWithGt(pools: readonly LimitPool[]) {
  let captured: ReturnType<typeof buildPhoneLimitGroups> = [];
  function Probe() {
    const m: MessageResolver = useMessages();
    captured = buildPhoneLimitGroups(pools, m);
    return null;
  }
  act(() => {
    root.render(createElement(Probe));
  });
  return captured;
}

function makeAccount(input: {
  key: string;
  driver: string;
  displayName?: string | null;
  plan?: string;
  credits?: number;
  windows: LimitAccount["limits"]["windows"];
}): LimitAccount {
  return {
    key: input.key,
    driver: ProviderDriverKind.make(input.driver),
    displayName: input.displayName ?? null,
    namedBy: {
      environmentId: EnvironmentId.make("env-1"),
      instanceId: ProviderInstanceId.make(input.key),
    },
    email: undefined,
    plan: input.plan,
    accentColor: undefined,
    environments: [{ environmentId: EnvironmentId.make("env-1"), label: "Mac Studio" }],
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt: "2027-01-01T12:00:00.000Z",
      windows: input.windows,
      ...(input.credits
        ? { resetCredits: { availableCount: input.credits, nextExpiresAt: undefined } }
        : {}),
    },
  };
}

function makePools(accounts: LimitAccount[]): readonly LimitPool[] {
  return collectLimitPools(accounts, NOW);
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.showUsed = false;
  state.navigate.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("buildPhoneLimitGroups", () => {
  it("groups all windows per provider and keeps distinct subtitle/plan and credits on the card header", () => {
    const pools = makePools([
      makeAccount({
        key: "codex",
        driver: "codex",
        plan: "Pro",
        credits: 2,
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 2,
            windowDurationMins: 300,
            resetsAt: "2027-01-01T14:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 18,
            windowDurationMins: 10080,
            resetsAt: "2027-01-05T12:00:00.000Z",
          },
        ],
      }),
      makeAccount({
        key: "antigravity",
        driver: "antigravity",
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "Session",
            usedPercent: 15,
            windowDurationMins: 300,
            resetsAt: "2027-01-01T14:00:00.000Z",
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 85,
            windowDurationMins: 10080,
            resetsAt: "2027-01-06T12:00:00.000Z",
          },
          {
            id: "3p-5h",
            kind: "session",
            label: "Claude and GPT session",
            usedPercent: 4,
            windowDurationMins: 300,
            resetsAt: "2027-01-01T16:00:00.000Z",
          },
        ],
      }),
    ]);

    const groups = readGroupsWithGt(pools);
    expect(groups).toHaveLength(2);

    const codex = groups.find((group) => group.driver === "codex")!;
    expect(codex.title).toBe("Codex");
    expect(codex.subtitle).toBe("Pro");
    expect(codex.credits).toBe(2);
    expect(codex.windows).toHaveLength(2);
    expect(codex.windows.map((w) => w.title)).toEqual(["These 5 hours", "This week"]);

    const antigravity = groups.find((group) => group.driver === "antigravity")!;
    expect(antigravity.title).toBe("Antigravity");
    expect(antigravity.subtitle).toBeNull();
    expect(antigravity.windows).toHaveLength(3);
    expect(antigravity.windows.map((w) => w.title)).toEqual([
      "These 5 hours",
      "This week",
      "Claude and GPT session",
    ]);
    expect(antigravity.windows[2]?.accessibilityTitle).toContain("Antigravity");
  });
});

describe("PhoneLimitPools", () => {
  it("renders one card per provider, highlights only low windows, toggles showUsed, and navigates on press", () => {
    const pools = makePools([
      makeAccount({
        key: "antigravity",
        driver: "antigravity",
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "Session",
            usedPercent: 2,
            windowDurationMins: 300,
            resetsAt: "2027-01-01T14:00:00.000Z",
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 85,
            windowDurationMins: 10080,
            resetsAt: "2027-01-06T12:00:00.000Z",
          },
        ],
      }),
    ]);

    act(() => {
      root.render(createElement(PhoneLimitPools, { pools, now: NOW, environmentIds: ["env-1"] }));
    });

    // Only one card and one provider icon for both Antigravity windows.
    expect(container.querySelectorAll('[data-testid="phone-limit-card-antigravity"]')).toHaveLength(
      1,
    );
    expect(container.querySelectorAll('[data-provider-icon="antigravity"]')).toHaveLength(1);
    expect(container.textContent).toContain("98% left");
    expect(container.textContent).toContain("15% left");

    const healthyRow = container.querySelector(
      '[data-testid="phone-limit-window-gemini-5h"]',
    ) as HTMLButtonElement;
    const lowRow = container.querySelector(
      '[data-testid="phone-limit-window-gemini-weekly"]',
    ) as HTMLButtonElement;
    expect(healthyRow.getAttribute("data-bg")).toBe("transparent");
    expect(lowRow.getAttribute("data-bg")).toBe("#fef3c7");

    act(() => {
      healthyRow.click();
    });
    expect(state.navigate).toHaveBeenCalledWith("SettingsUsageAccount", {
      accountKey: "antigravity",
      windowId: "gemini-5h",
      windowKind: "session",
      environmentIds: ["env-1"],
    });

    // Switching showUsed flips percentages cleanly.
    state.showUsed = true;
    act(() => {
      root.render(createElement(PhoneLimitPools, { pools, now: NOW, environmentIds: ["env-1"] }));
    });
    expect(container.textContent).toContain("2% used");
    expect(container.textContent).toContain("85% used");
  });

  it("keeps individual accounts tappable in multi-account pooled windows", () => {
    const pools = makePools([
      makeAccount({
        key: "codex-a",
        driver: "codex",
        displayName: "Work",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 10,
            windowDurationMins: 300,
            resetsAt: "2027-01-01T14:00:00.000Z",
          },
        ],
      }),
      makeAccount({
        key: "codex-b",
        driver: "codex",
        displayName: "Personal",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 40,
            windowDurationMins: 300,
            resetsAt: "2027-01-01T15:00:00.000Z",
          },
        ],
      }),
    ]);

    act(() => {
      root.render(createElement(PhoneLimitPools, { pools, now: NOW, environmentIds: null }));
    });

    expect(container.querySelectorAll('[data-testid="phone-limit-card-codex"]')).toHaveLength(1);
    expect(container.textContent).toContain("Work");
    expect(container.textContent).toContain("Personal");
    expect(container.textContent).toContain("90% left");
    expect(container.textContent).toContain("60% left");

    const buttons = Array.from(container.querySelectorAll("button"));
    const personalBtn = buttons.find((btn) => btn.textContent?.includes("Personal"));
    expect(personalBtn).toBeDefined();
    act(() => {
      personalBtn!.click();
    });
    expect(state.navigate).toHaveBeenCalledWith("SettingsUsageAccount", {
      accountKey: "codex-b",
      windowId: "session",
      windowKind: "session",
      environmentIds: null,
    });
  });
});
