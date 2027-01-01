// oxlint-disable t3code/no-mock-soup-in-tests -- React Native primitives, Reanimated, and gesture handler have no jsdom counterpart.
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { act, createElement, useEffect, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  reduceMotion: false,
  phone: true,
  canReadDiagnostics: false,
  panEnd: null as null | ((event: object, success: boolean) => void),
  sharedWrites: [] as Array<{ value: unknown }>,
  timingCalls: [] as Array<{ target: number; duration?: number }>,
  springCalls: [] as Array<{ target: number }>,
  paneLayout: null as null | ((event: { nativeEvent: { layout: { width: number } } }) => void),
  activeObservers: null as null | Set<Set<() => void>>,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android", Version: "15" },
  useWindowDimensions: () => ({ width: 360, height: 800, scale: 1, fontScale: 1 }),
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
    readonly entering?: unknown;
    readonly exiting?: unknown;
    readonly testID?: string;
    readonly className?: string;
    readonly children?: ReactNode;
    readonly style?: unknown;
    readonly pointerEvents?: string;
    readonly importantForAccessibility?: string;
    readonly accessibilityElementsHidden?: boolean;
    readonly onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
  }) => {
    if (props.className === "flex-1 overflow-hidden" && props.onLayout) {
      mocks.paneLayout = props.onLayout;
    }
    const style = Array.isArray(props.style)
      ? Object.assign({}, ...props.style.flat(Infinity).filter(Boolean))
      : ((props.style ?? {}) as Record<string, unknown>);
    const transforms = Array.isArray(style.transform)
      ? (style.transform as Array<Record<string, unknown>>)
      : [];
    const tx = transforms.find((item) => "translateX" in item)?.translateX;
    return createElement(
      "div",
      {
        "data-testid": props.testID,
        "data-opacity": style.opacity === undefined ? undefined : String(style.opacity),
        "data-ty": transforms.find((item) => "translateY" in item)?.translateY,
        "data-enter": props.entering,
        "data-exit": props.exiting,
        "data-tx": tx === undefined ? undefined : String(tx),
        "data-height": style.height === undefined ? undefined : String(style.height),
        "data-bg": style.backgroundColor === undefined ? undefined : String(style.backgroundColor),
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
  const {
    useLayoutEffect: reactUseLayoutEffect,
    useRef: reactUseRef,
    useState: reactUseState,
  } = await import("react");

  const readStyle = (style: unknown): Record<string, unknown> => {
    const flat = Array.isArray(style)
      ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
      : ((style ?? {}) as Record<string, unknown>);
    return typeof flat === "object" && flat !== null ? flat : {};
  };

  function AnimatedView(props: {
    readonly entering?: unknown;
    readonly exiting?: unknown;
    readonly testID?: string;
    readonly className?: string;
    readonly children?: ReactNode;
    readonly style?: unknown;
    readonly pointerEvents?: "box-none" | "none" | "box-only" | "auto";
    readonly importantForAccessibility?: "auto" | "yes" | "no" | "no-hide-descendants";
    readonly accessibilityElementsHidden?: boolean;
  }) {
    const items = (Array.isArray(props.style) ? props.style.flat(Infinity) : [props.style]).filter(
      (item): item is Record<string, unknown> => Boolean(item),
    );
    const hasAnimated = items.some((item) => typeof item.__animatedFn === "function");
    const [, setTick] = reactUseState(0);
    const notifyRef = reactUseRef<() => void>(() => {});
    const mountedRef = reactUseRef(true);
    const subscribedRef = reactUseRef(new Set<Set<() => void>>());
    notifyRef.current = () => {
      if (mountedRef.current) setTick((value) => value + 1);
    };
    const notify = reactUseRef(() => notifyRef.current()).current;
    reactUseLayoutEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        for (const listeners of subscribedRef.current) listeners.delete(notify);
        subscribedRef.current.clear();
      };
    }, [notify]);

    for (const listeners of subscribedRef.current) listeners.delete(notify);
    subscribedRef.current.clear();

    const evaluated: Record<string, unknown> = {};
    if (hasAnimated) {
      const prevObservers = mocks.activeObservers;
      mocks.activeObservers = subscribedRef.current;
      try {
        for (const item of items) {
          if (typeof item.__animatedFn === "function") {
            Object.assign(evaluated, (item.__animatedFn as () => Record<string, unknown>)());
          } else {
            Object.assign(evaluated, item);
          }
        }
      } finally {
        mocks.activeObservers = prevObservers;
      }
      for (const listeners of subscribedRef.current) listeners.add(notify);
    } else {
      Object.assign(evaluated, readStyle(props.style));
    }
    return createElement(View, { ...props, style: evaluated });
  }

  return {
    default: { View: AnimatedView },
    Easing: { cubic: "cubic", out: (fn: unknown) => fn, bezier: () => "bezier" },
    LinearTransition: {
      springify: () => ({ mass: () => ({ stiffness: () => ({ damping: () => "reflow" }) }) }),
    },
    FadeInDown: { duration: () => ({ reduceMotion: () => "enter" }) },
    FadeOutDown: { duration: () => ({ reduceMotion: () => "exit" }) },
    FadeIn: {
      duration: () => ({ reduceMotion: () => undefined }),
      delay: () => ({ duration: () => ({ reduceMotion: () => undefined }) }),
    },
    ReduceMotion: { System: "system" },
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    useAnimatedStyle: (fn: () => Record<string, unknown>) => ({ __animatedFn: fn }),
    useSharedValue: <T,>(initial: T) =>
      reactUseState(() => {
        let value: unknown = initial;
        const listeners = new Set<() => void>();
        return {
          get: () => {
            mocks.activeObservers?.add(listeners);
            return value;
          },
          set: (next: unknown) => {
            const resolved =
              typeof next === "object" && next !== null && "__target" in next
                ? (next as { __target: unknown }).__target
                : next;
            mocks.sharedWrites.push({ value: next });
            if (Object.is(value, resolved)) return;
            value = resolved;
            for (const listener of listeners) listener();
          },
        };
      })[0],
    withSpring: (target: number) => {
      mocks.springCalls.push({ target });
      return { __kind: "spring", __target: target };
    },
    withTiming: (target: number, config?: { duration?: number }) => {
      mocks.timingCalls.push({ target, duration: config?.duration });
      return { __kind: "timing", __target: target };
    },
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
  COLLAPSE_SPRING: {},
  DISMISS_SPRING: {},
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
  ScreenScrollView: (props: {
    readonly refreshControl?: ReactNode;
    readonly children?: ReactNode;
  }) =>
    createElement("div", { "data-testid": "usage-scroll" }, props.refreshControl, props.children),
}));
vi.mock("../../../components/ui/RefreshControl", () => ({
  RefreshControl: (props: { readonly enabled?: boolean; readonly refreshing?: boolean }) =>
    createElement("div", {
      "data-testid": "refresh-control",
      "data-enabled": String(props.enabled ?? true),
      "data-refreshing": String(Boolean(props.refreshing)),
    }),
}));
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
  useUsage: () => {
    const env = {
      environmentId: EnvironmentId.make("env-1"),
      label: "Mac",
      canReadDiagnostics: mocks.canReadDiagnostics,
      accessRequests: [],
      summary: { sources: [] },
      error: null,
      phase: "ready",
      isPending: false,
    };
    const daily = mocks.canReadDiagnostics
      ? [
          {
            day: "2026-12-26",
            costUsd: 10,
            totalTokens: 1000,
            byProvider: new Map([
              ["claude", { costUsd: 9, totalTokens: 200 }],
              ["codex", { costUsd: 1, totalTokens: 800 }],
            ]),
          },
          {
            day: "2026-12-27",
            costUsd: 2,
            totalTokens: 4000,
            byProvider: new Map([
              ["claude", { costUsd: 1, totalTokens: 1000 }],
              ["codex", { costUsd: 1, totalTokens: 3000 }],
            ]),
          },
        ]
      : [];
    return {
      merged: {
        sessions: 3,
        costUsd: 12,
        totalTokens: 5000,
        inputTokens: 3000,
        outputTokens: 2000,
        cachedTokens: 0,
        reasoningTokens: 0,
        providers: mocks.canReadDiagnostics
          ? [
              {
                provider: "claude",
                sessions: 2,
                costUsd: 10,
                totalTokens: 1200,
                inputTokens: 800,
                outputTokens: 400,
                cachedTokens: 0,
                reasoningTokens: 0,
              },
              {
                provider: "codex",
                sessions: 1,
                costUsd: 2,
                totalTokens: 3800,
                inputTokens: 2200,
                outputTokens: 1600,
                cachedTokens: 0,
                reasoningTokens: 0,
              },
            ]
          : [],
        models: [],
        daily,
        hourly: [],
        duplicateSources: [],
      },
      environments: [env],
      selectedEnvironments: [env],
      isPending: false,
      refresh: vi.fn(async () => {}),
    };
  },
}));
vi.mock("../../layout/workspace/WorkspaceTabsContext", async () => {
  const { createContext } = await import("react");
  return { WorkspaceTabsContext: createContext(null) };
});
vi.mock("../../usage/ChatGptUsageSummary", () => ({ ChatGptUsageSummary: () => null }));
vi.mock("../../usage/UsageAccessCard", () => ({ UsageAccessCard: () => null }));
vi.mock("../../usage/phone/PhoneUsageStates", () => ({
  PhoneAway: () => null,
  PhoneNoUsage: () => createElement("div", { "data-testid": "phone-no-usage" }, "Usage body"),
}));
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

vi.mock("../../threads/floating-working-control", () => ({ CONTROL_OVERLAY_OFFSET: 48 }));
vi.mock("../../../components/phone/PhoneSnackbar", () => ({ PhoneSnackbar: () => null }));
vi.mock("../../../components/phone/PhoneText", () => ({ PhoneText: () => null }));
vi.mock("../../../components/phone/PressMorph", () => ({ PressMorph: () => null }));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
import { LiftedOverlay } from "../../threads/phone/OverMessageBox";
import { WorkspaceTabPanes } from "../../layout/workspace/WorkspaceTabPanes";
import { UsageDailyChart } from "../../usage/UsageDailyChart";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { EnvironmentPager } from "./EnvironmentPager";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.reduceMotion = false;
  mocks.phone = true;
  mocks.canReadDiagnostics = false;
  mocks.panEnd = null;
  mocks.paneLayout = null;
  mocks.sharedWrites.length = 0;
  mocks.timingCalls.length = 0;
  mocks.springCalls.length = 0;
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

it("keeps room jump motion off the composer lift and disables it at runtime", async () => {
  const view = () => (
    <LiftedOverlay lift={{ value: 64 } as never}>
      <span>Jump</span>
    </LiftedOverlay>
  );
  await render(view());
  const inner = container.querySelector("span")!.parentElement!;
  expect(inner.parentElement!.dataset.ty).toBe("-64");
  expect(inner.parentElement!.dataset.enter).toBeUndefined();
  expect(inner.dataset.ty).toBeUndefined();
  expect(inner.dataset.enter).toBe("enter");
  expect(inner.dataset.exit).toBe("exit");
  mocks.reduceMotion = true;
  await render(view());
  expect(inner.dataset.enter).toBeUndefined();
  expect(inner.dataset.exit).toBeUndefined();
  expect(inner.parentElement!.dataset.ty).toBe("-64");
});

it("WorkspaceTabPanes slides full measured width, isolates hidden panes, settles A->B->A, and never replays on animate toggle", async () => {
  vi.useFakeTimers();
  let mountsA = 0;
  function ListA() {
    useEffect(() => {
      mountsA += 1;
    }, []);
    return createElement("div", { "data-testid": "list-a" }, "A");
  }
  const tabs = ["threads", "usage", "issues"] as const;
  const view = (selected: (typeof tabs)[number], animate = true) => (
    <WorkspaceTabPanes
      tabs={tabs}
      selected={selected}
      animate={animate}
      backgroundColor="#111111"
      renderTab={(tab) =>
        tab === "threads" ? <ListA /> : createElement("div", { "data-testid": `list-${tab}` }, tab)
      }
    />
  );

  await render(view("threads"));
  // Measure a real phone width (390dp).
  await act(async () => mocks.paneLayout?.({ nativeEvent: { layout: { width: 390 } } }));
  const paneOf = (id: string) =>
    container.querySelector(`[data-testid="list-${id}"]`)!.parentElement!;
  const listADom = container.querySelector('[data-testid="list-a"]')!;
  expect(paneOf("a").getAttribute("data-opacity")).toBe("1");
  expect(paneOf("a").getAttribute("data-z")).toBe("2");
  expect(paneOf("a").getAttribute("data-pointer")).toBe("auto");

  // A -> B: full-width directional slide (+390 -> 0 for incoming B, 0 -> -390 for outgoing A).
  mocks.sharedWrites.length = 0;
  mocks.timingCalls.length = 0;
  await render(view("usage"));
  expect(mocks.sharedWrites.some((write) => write.value === 390)).toBe(true);
  expect(mocks.timingCalls).toContainEqual({ target: 0, duration: 240 });
  expect(mocks.timingCalls).toContainEqual({ target: -390, duration: 240 });
  expect(paneOf("usage").getAttribute("data-opacity")).toBe("1");
  expect(paneOf("usage").getAttribute("data-z")).toBe("2");
  expect(paneOf("usage").getAttribute("data-pointer")).toBe("auto");
  expect(paneOf("a").getAttribute("data-opacity")).toBe("1");
  expect(paneOf("a").getAttribute("data-z")).toBe("1");
  expect(paneOf("a").getAttribute("data-pointer")).toBe("none");
  expect(paneOf("a").getAttribute("data-a11y")).toBe("no-hide-descendants");
  expect(paneOf("a").getAttribute("aria-hidden")).toBe("true");

  // Rapid B -> A before settle finishes: reverses direction (+390 for B, 0 for A) with same DOM node.
  mocks.timingCalls.length = 0;
  await render(view("threads"));
  expect(container.querySelector('[data-testid="list-a"]')).toBe(listADom);
  expect(mountsA).toBe(1);
  expect(mocks.timingCalls).toContainEqual({ target: 0, duration: 240 });
  expect(mocks.timingCalls).toContainEqual({ target: 390, duration: 240 });
  expect(paneOf("a").getAttribute("data-z")).toBe("2");
  expect(paneOf("a").getAttribute("data-pointer")).toBe("auto");
  expect(paneOf("usage").getAttribute("data-z")).toBe("1");
  expect(paneOf("usage").getAttribute("data-pointer")).toBe("none");

  await act(async () => vi.advanceTimersByTime(270));
  expect(paneOf("usage").getAttribute("data-opacity")).toBe("0");
  expect(paneOf("usage").getAttribute("data-z")).toBe("0");
  expect(paneOf("usage").getAttribute("data-pointer")).toBe("none");

  // Toggling animate/reduceMotion after settling MUST NOT replay the finished transition.
  mocks.timingCalls.length = 0;
  mocks.reduceMotion = true;
  await render(view("threads"));
  mocks.reduceMotion = false;
  await render(view("threads"));
  await render(view("threads", false));
  await render(view("threads", true));
  expect(mocks.timingCalls).toEqual([]);

  // Switching while reduceMotion is enabled consumes the token and does not replay once re-enabled.
  mocks.reduceMotion = true;
  await render(view("usage"));
  expect(paneOf("usage").getAttribute("data-opacity")).toBe("1");
  expect(paneOf("a").getAttribute("data-opacity")).toBe("0");
  expect(paneOf("a").getAttribute("data-z")).toBe("0");
  mocks.timingCalls.length = 0;
  mocks.reduceMotion = false;
  await render(view("usage"));
  expect(mocks.timingCalls).toEqual([]);

  await render(view("threads"));
  mocks.sharedWrites.length = 0;
  await render(view("issues"));
  const outgoing = mocks.sharedWrites.findIndex(
    ({ value }) =>
      typeof value === "object" && value !== null && "__target" in value && value.__target === -390,
  );
  expect(mocks.sharedWrites.slice(outgoing - 2, outgoing).map((write) => write.value)).toEqual([
    0, 1,
  ]);
  expect(paneOf("usage").dataset.opacity).toBe("0");
  expect(paneOf("issues").dataset.pointer).toBe("auto");
});

it("EnvironmentPager keeps page visible on blocked and same-batch A->B->A swipes", async () => {
  const envA = EnvironmentId.make("env-a");
  const envB = EnvironmentId.make("env-b");
  const onChange = vi.fn();
  let blocked = true;
  let commitEnv = (_next: EnvironmentId | null) => {};
  let rerender = () => {};

  function Harness() {
    const [selected, setSelected] = useState<EnvironmentId | null>(envA);
    const [, setTick] = useState(0);
    commitEnv = setSelected;
    rerender = () => setTick((value) => value + 1);
    return (
      <EnvironmentPager
        environmentIds={[envA, envB]}
        selectedEnvironmentId={selected}
        enabled
        withAll={false}
        isBlocked={() => blocked}
        onChange={(next) => {
          onChange(next);
          setSelected(next);
        }}
      >
        <div data-testid="pager-body">{selected}</div>
      </EnvironmentPager>
    );
  }

  await render(<Harness />);
  const pageView = () => container.querySelector('[data-testid="pager-body"]')!.parentElement!;

  // Blocked swipe never writes opacity: 0.
  mocks.sharedWrites.length = 0;
  await act(async () => mocks.panEnd!({ translationX: -120, velocityX: -600 }, true));
  expect(onChange).not.toHaveBeenCalled();
  expect(mocks.sharedWrites.some((write) => write.value === 0)).toBe(false);
  expect(pageView().getAttribute("data-opacity")).toBe("1");

  // Same-batch A -> B -> A with withAll=false: final env stays A, opacity stays 1, x springs back to 0.
  blocked = false;
  mocks.sharedWrites.length = 0;
  mocks.springCalls.length = 0;
  await act(async () => {
    mocks.panEnd!({ translationX: -120, velocityX: -600 }, true);
    mocks.panEnd!({ translationX: 120, velocityX: 600 }, true);
  });
  expect(onChange.mock.calls.map(([id]) => id)).toEqual([envB, envA]);
  expect(container.querySelector('[data-testid="pager-body"]')?.textContent).toBe(envA);
  expect(pageView().getAttribute("data-opacity")).toBe("1");
  expect(mocks.sharedWrites.some((write) => write.value === 0)).toBe(false);
  expect(mocks.springCalls).toContainEqual({ target: 0 });

  // Normal committed A -> B springs in from +230.
  onChange.mockReset();
  mocks.sharedWrites.length = 0;
  await act(async () => mocks.panEnd!({ translationX: -120, velocityX: -600 }, true));
  expect(onChange).toHaveBeenCalledWith(envB);
  expect(container.querySelector('[data-testid="pager-body"]')?.textContent).toBe(envB);
  expect(mocks.sharedWrites.some((write) => write.value === 230)).toBe(true);
  expect(pageView().getAttribute("data-opacity")).toBe("1");

  // Reduced motion switches back to A without fading to 0 or starting a spring.
  onChange.mockReset();
  mocks.reduceMotion = true;
  await act(async () => {
    commitEnv(envB);
    rerender();
  });
  mocks.sharedWrites.length = 0;
  mocks.springCalls.length = 0;
  await act(async () => mocks.panEnd!({ translationX: 120, velocityX: 600 }, true));
  expect(onChange).toHaveBeenCalledWith(envA);
  expect(pageView().getAttribute("data-opacity")).toBe("1");
  expect(pageView().getAttribute("data-tx")).toBe("0");
  expect(mocks.springCalls).toEqual([]);
});

it("UsageRouteScreen keeps RefreshControl mounted without diagnostics permission and animates real chart heights", async () => {
  mocks.canReadDiagnostics = false;
  await render(<UsageRouteScreen />);
  const scroll = container.querySelector('[data-testid="usage-scroll"]')!;
  const refresh = container.querySelector('[data-testid="refresh-control"]')!;
  expect(refresh.getAttribute("data-enabled")).toBe("true");

  const pressChip = (label: string) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === label,
    )!;

  // Switching Limits -> Cost with canReadDiagnostics=false keeps RefreshControl mounted (enabled=false).
  mocks.sharedWrites.length = 0;
  await act(async () => pressChip("What it cost").click());
  expect(container.querySelector('[data-testid="usage-scroll"]')).toBe(scroll);
  expect(container.querySelector('[data-testid="refresh-control"]')).toBe(refresh);
  expect(refresh.getAttribute("data-enabled")).toBe("false");
  expect(container.querySelector('[data-testid="phone-no-usage"]')).not.toBeNull();
  expect(mocks.sharedWrites.some((write) => write.value === 0.92)).toBe(true);
  expect(mocks.sharedWrites.some((write) => write.value === 0)).toBe(false);

  // Real UsageDailyChart with non-empty data and distinct Cost vs Token distributions.
  const days = ["2026-12-26", "2026-12-27"];
  const daily: readonly DailyTotals[] = [
    {
      day: "2026-12-26",
      costUsd: 10,
      totalTokens: 1000,
      byProvider: new Map([
        ["claude", { costUsd: 9, totalTokens: 200 }],
        ["codex", { costUsd: 1, totalTokens: 800 }],
      ]),
    },
    {
      day: "2026-12-27",
      costUsd: 2,
      totalTokens: 4000,
      byProvider: new Map([
        ["claude", { costUsd: 1, totalTokens: 1000 }],
        ["codex", { costUsd: 1, totalTokens: 3000 }],
      ]),
    },
  ];
  await render(<UsageDailyChart days={days} daily={daily} metric="cost" height={100} />);
  const segHeights = () =>
    Array.from(container.querySelectorAll<HTMLDivElement>("[data-bg]")).map((el) =>
      Number(el.getAttribute("data-height")),
    );
  // Day 1 cost max=10: claude=90, codex=10; Day 2: claude=10, codex=10.
  expect(segHeights()).toEqual([90, 10, 10, 10]);

  // Switch Cost -> Tokens: animates bars & segments with 220ms UI-thread timing.
  mocks.timingCalls.length = 0;
  await render(<UsageDailyChart days={days} daily={daily} metric="tokens" height={100} />);
  // Day 1 token max=4000: claude=5, codex=20; Day 2: claude=25, codex=75.
  expect(segHeights()).toEqual([5, 20, 25, 75]);
  expect(mocks.timingCalls.length).toBeGreaterThanOrEqual(6);
  expect(mocks.timingCalls.every((call) => call.duration === 220)).toBe(true);

  // Rapid interrupt Tokens -> Cost retargets back to cost heights immediately.
  mocks.timingCalls.length = 0;
  await render(<UsageDailyChart days={days} daily={daily} metric="cost" height={100} />);
  expect(segHeights()).toEqual([90, 10, 10, 10]);
  expect(mocks.timingCalls.some((call) => call.target === 90 && call.duration === 220)).toBe(true);

  // Reduced motion updates synchronously without withTiming.
  mocks.reduceMotion = true;
  await render(<UsageDailyChart days={days} daily={daily} metric="cost" height={100} />);
  mocks.timingCalls.length = 0;
  await render(<UsageDailyChart days={days} daily={daily} metric="tokens" height={100} />);
  expect(segHeights()).toEqual([5, 20, 25, 75]);
  expect(mocks.timingCalls).toEqual([]);

  // Dense 90-day multi-provider chart uses a single lightweight container transition instead of per-bar layout animations.
  mocks.reduceMotion = false;
  const denseDays = Array.from({ length: 90 }, (_, index) => `day-${index}`);
  const denseDaily: readonly DailyTotals[] = denseDays.map((day, index) => ({
    day,
    costUsd: index + 1,
    totalTokens: (90 - index) * 100,
    byProvider: new Map([
      ["claude", { costUsd: index + 0.5, totalTokens: 40 }],
      ["codex", { costUsd: 0.5, totalTokens: (90 - index) * 100 - 40 }],
    ]),
  }));
  await render(<UsageDailyChart days={denseDays} daily={denseDaily} metric="cost" height={100} />);
  mocks.timingCalls.length = 0;
  await render(
    <UsageDailyChart days={denseDays} daily={denseDaily} metric="tokens" height={100} />,
  );
  expect(mocks.timingCalls).toEqual([{ target: 1, duration: 180 }]);
});
