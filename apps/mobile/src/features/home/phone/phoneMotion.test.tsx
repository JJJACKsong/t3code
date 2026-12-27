// oxlint-disable t3code/no-mock-soup-in-tests -- React Native primitives, Reanimated, and gesture handler have no jsdom counterpart.
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  reduceMotion: false,
  phone: true,
  panEnd: null as null | ((event: object, success: boolean) => void),
  sharedWrites: [] as Array<{ label?: string; value: unknown }>,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android", Version: "15" },
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly onPress?: () => void;
  }) =>
    createElement(
      "button",
      { type: "button", "aria-label": props.accessibilityLabel, onClick: props.onPress },
      props.children,
    ),
  ScrollView: ({ children }: { readonly children?: ReactNode }) =>
    createElement("div", { "data-testid": "scroll" }, children),
  StyleSheet: {
    absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    create: <T,>(styles: T) => styles,
    flatten: (style: unknown) =>
      Array.isArray(style)
        ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
        : (style ?? {}),
  },
  Text: ({ children }: { readonly children?: ReactNode }) => createElement("span", null, children),
  View: (props: {
    readonly testID?: string;
    readonly children?: ReactNode;
    readonly style?: unknown;
    readonly pointerEvents?: string;
    readonly importantForAccessibility?: string;
    readonly accessibilityElementsHidden?: boolean;
  }) => {
    const style = Array.isArray(props.style)
      ? Object.assign({}, ...props.style.flat(Infinity).filter(Boolean))
      : ((props.style ?? {}) as Record<string, unknown>);
    return createElement(
      "div",
      {
        "data-testid": props.testID,
        "data-opacity": style.opacity === undefined ? undefined : String(style.opacity),
        "data-z": style.zIndex === undefined ? undefined : String(style.zIndex),
        "data-pointer": props.pointerEvents,
        "data-a11y": props.importantForAccessibility,
        "aria-hidden": props.accessibilityElementsHidden,
      },
      props.children,
    );
  },
}));

vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  const { useState } = await import("react");
  return {
    default: { View },
    Easing: { cubic: "cubic", out: (fn: unknown) => fn },
    FadeIn: {
      duration: () => ({ reduceMotion: () => undefined }),
      delay: () => ({ duration: () => ({ reduceMotion: () => undefined }) }),
    },
    ReduceMotion: { System: "system" },
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useSharedValue: <T,>(initial: T) =>
      useState(() => {
        let value: unknown = initial;
        return {
          get: () => value,
          set: (next: unknown) => {
            mocks.sharedWrites.push({ value: next });
            value =
              typeof next === "object" && next !== null && "__target" in next
                ? (next as { __target: unknown }).__target
                : next;
          },
        };
      })[0],
    withSpring: (target: number) => ({ __kind: "spring", __target: target }),
    withTiming: (target: number) => ({ __kind: "timing", __target: target }),
  };
});

vi.mock("react-native-gesture-handler", () => ({
  Gesture: {
    Pan: () => {
      const builder = {
        enabled: () => builder,
        hitSlop: () => builder,
        activeOffsetX: () => builder,
        failOffsetY: () => builder,
        onUpdate: () => builder,
        onEnd: (handler: (event: object, success: boolean) => void) => {
          mocks.panEnd = handler;
          return builder;
        },
        onFinalize: () => builder,
      };
      return builder;
    },
  },
  GestureDetector: ({ children }: { readonly children?: ReactNode }) => children,
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useRoute: () => ({ params: undefined }),
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mSource, useLocale: () => "en" };
});
vi.mock("expo-device", () => ({ manufacturer: "Google" }));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("../../../lib/appState", () => ({ useReduceMotionEnabled: () => mocks.reduceMotion }));
vi.mock("../../layout/useAndroidPhone", () => ({ useAndroidPhone: () => mocks.phone }));
vi.mock("../../layout/workspace-content-width", () => ({
  useWorkspaceSettledContentWidth: () => 360,
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  FAST_SPRING: { kind: "fast" },
  SLOW_SPRING: { kind: "slow" },
}));
vi.mock("../../../components/phone/ChipRow", () => ({
  ChipRow: ({ children }: { readonly children?: ReactNode }) =>
    createElement("div", { "data-testid": "view-chips" }, children),
}));
vi.mock("../../../components/phone/PhoneChip", () => ({
  PhoneChip: (props: { label: string; selected?: boolean; onPress: () => void }) =>
    createElement(
      "button",
      { type: "button", "aria-pressed": Boolean(props.selected), onClick: props.onPress },
      props.label,
    ),
}));
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { readonly children?: ReactNode }) =>
    createElement("div", { "data-testid": "usage-scroll" }, children),
}));
vi.mock("../../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../../components/ui/SegmentedControl", () => ({ SegmentedControl: () => null }));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) =>
    createElement("span", null, children),
}));
vi.mock("../../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../../components/ui/menuActionItems", () => ({ providerMenuImage: () => undefined }));
vi.mock("../../settings/components/SettingsScreen", () => ({
  SettingsScreen: ({ children }: { readonly children?: ReactNode }) =>
    createElement("div", { "data-testid": "settings-screen" }, children),
}));
vi.mock("../../settings/components/SettingsSection", () => ({
  SettingsSection: ({ children }: { readonly children?: ReactNode }) =>
    createElement("section", null, children),
}));
vi.mock("../../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en-US" }));
vi.mock("../../../state/usage", () => ({
  useUsage: () => ({
    merged: {
      sessions: 3,
      costUsd: 1.25,
      totalTokens: 5000,
      inputTokens: 3000,
      outputTokens: 2000,
      cachedTokens: 0,
      reasoningTokens: 0,
      providers: [],
      models: [],
      daily: [],
      hourly: [],
      duplicateSources: [],
    },
    environments: [],
    selectedEnvironments: [],
    isPending: false,
    refresh: vi.fn(async () => {}),
  }),
}));
vi.mock("../../usage/ChatGptUsageSummary", () => ({ ChatGptUsageSummary: () => null }));
vi.mock("../../usage/UsageAccessCard", () => ({ UsageAccessCard: () => null }));
vi.mock("../../usage/phone/PhoneUsageStates", () => ({
  PhoneAway: () => null,
  PhoneNoUsage: () => createElement("div", { "data-testid": "phone-no-usage" }, "Usage body"),
}));
vi.mock("../../usage/UsageDailyChart", () => ({ UsageDailyChart: () => null }));
vi.mock("../../usage/UsageLimitsSection", () => ({
  useRefreshLimits: () => ({
    refreshing: false,
    now: Date.now(),
    failedLabels: [],
    refresh: vi.fn(),
  }),
}));
vi.mock("../../usage/usageProviders", () => ({
  PROVIDER_LABEL: { claude: "Claude", codex: "Codex" },
  PROVIDER_ORDER: ["claude", "codex"],
  usageProviderDriver: (provider: string) => provider,
  useProviderColors: () => ({ claude: "#d97757", codex: "#10a37f" }),
  useUsageMixColors: () => ({}),
}));
vi.mock("../../usage/UsageLimitsPooled", () => ({
  UsageLimitsSection: () => createElement("div", { "data-testid": "limits-body" }, "Limits body"),
}));

import { WorkspaceTabPanes } from "../../layout/workspace/WorkspaceTabPanes";
import { EnvironmentPager } from "./EnvironmentPager";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.reduceMotion = false;
  mocks.phone = true;
  mocks.panEnd = null;
  mocks.sharedWrites.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const render = (node: ReactNode) => act(async () => root.render(node));

it("WorkspaceTabPanes keeps panes mounted, isolates hidden panes, and settles A->B->A on A", async () => {
  vi.useFakeTimers();
  let mountsA = 0;
  function ListA() {
    useEffect(() => {
      mountsA += 1;
    }, []);
    return createElement("div", { "data-testid": "list-a" }, "A");
  }
  const tabs = ["threads", "usage", "issues"] as const;
  const view = (selected: (typeof tabs)[number]) => (
    <WorkspaceTabPanes
      tabs={tabs}
      selected={selected}
      animate
      backgroundColor="#111111"
      renderTab={(tab) =>
        tab === "threads" ? <ListA /> : createElement("div", { "data-testid": `list-${tab}` }, tab)
      }
    />
  );

  await render(view("threads"));
  const paneOf = (id: string) =>
    container.querySelector(`[data-testid="list-${id}"]`)!.parentElement!;
  const listADom = container.querySelector('[data-testid="list-a"]')!;
  expect(paneOf("a").getAttribute("data-opacity")).toBe("1");
  expect(paneOf("a").getAttribute("data-z")).toBe("2");
  expect(paneOf("a").getAttribute("data-pointer")).toBe("auto");

  // A -> B: B is active on top, A stays opaque underneath and blocked from touch & screen readers.
  await render(view("usage"));
  expect(paneOf("usage").getAttribute("data-opacity")).toBe("1");
  expect(paneOf("usage").getAttribute("data-z")).toBe("2");
  expect(paneOf("usage").getAttribute("data-pointer")).toBe("auto");
  expect(paneOf("a").getAttribute("data-opacity")).toBe("1");
  expect(paneOf("a").getAttribute("data-z")).toBe("1");
  expect(paneOf("a").getAttribute("data-pointer")).toBe("none");
  expect(paneOf("a").getAttribute("data-a11y")).toBe("no-hide-descendants");
  expect(paneOf("a").getAttribute("aria-hidden")).toBe("true");

  // Rapid B -> A before settle finishes: lands on A with same persistent DOM node.
  await render(view("threads"));
  expect(container.querySelector('[data-testid="list-a"]')).toBe(listADom);
  expect(mountsA).toBe(1);
  expect(paneOf("a").getAttribute("data-z")).toBe("2");
  expect(paneOf("a").getAttribute("data-pointer")).toBe("auto");
  expect(paneOf("usage").getAttribute("data-z")).toBe("1");
  expect(paneOf("usage").getAttribute("data-pointer")).toBe("none");

  await act(async () => vi.advanceTimersByTime(250));
  expect(paneOf("usage").getAttribute("data-opacity")).toBe("0");
  expect(paneOf("usage").getAttribute("data-z")).toBe("0");
  expect(paneOf("usage").getAttribute("data-pointer")).toBe("none");

  // Reduced motion hides outgoing immediately.
  mocks.reduceMotion = true;
  await render(view("usage"));
  expect(paneOf("usage").getAttribute("data-opacity")).toBe("1");
  expect(paneOf("a").getAttribute("data-opacity")).toBe("0");
  expect(paneOf("a").getAttribute("data-z")).toBe("0");
});

it("EnvironmentPager never flashes blank on blocked or edge swipes and honors reduced motion", async () => {
  const envA = EnvironmentId.make("env-a");
  const envB = EnvironmentId.make("env-b");
  const onChange = vi.fn();

  await render(
    <EnvironmentPager
      environmentIds={[envA, envB]}
      selectedEnvironmentId={envA}
      enabled
      isBlocked={() => true}
      onChange={onChange}
    >
      <div>Page</div>
    </EnvironmentPager>,
  );

  mocks.sharedWrites.length = 0;
  await act(async () => mocks.panEnd!({ translationX: -120, velocityX: -600 }, true));
  expect(onChange).not.toHaveBeenCalled();
  // Blocked swipe must never write opacity: 0.
  expect(mocks.sharedWrites.some((write) => write.value === 0)).toBe(false);

  // Valid swipe hides and switches only after confirming next env exists.
  await render(
    <EnvironmentPager
      environmentIds={[envA, envB]}
      selectedEnvironmentId={envA}
      enabled
      isBlocked={() => false}
      onChange={onChange}
    >
      <div>Page</div>
    </EnvironmentPager>,
  );
  mocks.sharedWrites.length = 0;
  await act(async () => mocks.panEnd!({ translationX: -120, velocityX: -600 }, true));
  expect(onChange).toHaveBeenCalledWith(envB);
  expect(mocks.sharedWrites.some((write) => write.value === 0)).toBe(true);

  // Reduced motion switches without fading to 0.
  onChange.mockReset();
  mocks.reduceMotion = true;
  await render(
    <EnvironmentPager
      environmentIds={[envA, envB]}
      selectedEnvironmentId={envA}
      enabled
      isBlocked={() => false}
      onChange={onChange}
    >
      <div>Page</div>
    </EnvironmentPager>,
  );
  mocks.sharedWrites.length = 0;
  await act(async () => mocks.panEnd!({ translationX: -120, velocityX: -600 }, true));
  expect(onChange).toHaveBeenCalledWith(envB);
  expect(mocks.sharedWrites.some((write) => write.value === 0)).toBe(false);
});

it("UsageRouteScreen switches Limits/Cost/Tokens without unmounting or fading from 0 opacity", async () => {
  await render(<UsageRouteScreen />);
  expect(container.querySelector('[data-testid="limits-body"]')).not.toBeNull();
  const scroll = container.querySelector('[data-testid="usage-scroll"]')!;

  const pressChip = (label: string) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === label,
    )!;

  mocks.sharedWrites.length = 0;
  await act(async () => pressChip("What it cost").click());
  expect(container.querySelector('[data-testid="usage-scroll"]')).toBe(scroll);
  expect(container.querySelector('[data-testid="phone-no-usage"]')).not.toBeNull();
  // Opacity ramp starts near-opaque (0.92), never from 0 against the dark screen.
  expect(mocks.sharedWrites.some((write) => write.value === 0.92)).toBe(true);
  expect(mocks.sharedWrites.some((write) => write.value === 0)).toBe(false);

  mocks.sharedWrites.length = 0;
  await act(async () => pressChip("Tokens used").click());
  expect(container.querySelector('[data-testid="usage-scroll"]')).toBe(scroll);
  expect(mocks.sharedWrites.some((write) => write.value === 0.92)).toBe(true);
  expect(mocks.sharedWrites.some((write) => write.value === 0)).toBe(false);

  await act(async () => pressChip("Limits").click());
  expect(container.querySelector('[data-testid="usage-scroll"]')).toBe(scroll);
  expect(container.querySelector('[data-testid="limits-body"]')).not.toBeNull();

  // Reduced motion skips the opacity dip completely.
  mocks.reduceMotion = true;
  await render(<UsageRouteScreen />);
  mocks.sharedWrites.length = 0;
  await act(async () => pressChip("What it cost").click());
  expect(mocks.sharedWrites.some((write) => write.value === 0.92)).toBe(false);
});
