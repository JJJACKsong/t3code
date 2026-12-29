import * as NodeModule from "node:module";
import { describe, expect, it, vi } from "vite-plus/test";
import { act, createElement, useContext, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { AndroidHomeFabLayout } from "../../home/AndroidHomeFab.android";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import { WorkspaceRootScreen } from "./WorkspaceRootScreen.android";
import { WorkspaceTabsContext } from "./WorkspaceTabsContext";
import {
  androidStandaloneArchiveOpen,
  androidWorkspaceSettingsOpen,
} from "./android-workspace-tabs";
import {
  FLOATING_TABS,
  floatingTabsBarWidth,
  floatingTabsComposePosition,
  floatingTabsMetrics,
} from "./floating-workspace-tabs";
import {
  initialWorkspaceTabsState,
  workspaceTabsReducer,
  type WorkspaceTab,
  type WorkspaceTabsState,
} from "./workspace-tabs-state";

describe("workspace root navigation", () => {
  it("retains separate queries and positions across tabs, and cancels only the current search", () => {
    let state = initialWorkspaceTabsState();
    state = workspaceTabsReducer(state, { type: "scroll", tab: "threads", offset: 640 });
    state = workspaceTabsReducer(state, { type: "search" });
    state = workspaceTabsReducer(state, { type: "query", query: "keyboard" });
    state = workspaceTabsReducer(state, { type: "scroll", tab: "threads", offset: 160 });
    state = workspaceTabsReducer(state, { type: "expand" });
    state = workspaceTabsReducer(state, { type: "select", tab: "pullRequests" });
    expect(state.tabs.pullRequests.query).toBe("");
    state = workspaceTabsReducer(state, { type: "scroll", tab: "pullRequests", offset: 240 });
    state = workspaceTabsReducer(state, { type: "search" });
    state = workspaceTabsReducer(state, { type: "query", query: "navigation" });
    state = workspaceTabsReducer(state, { type: "select", tab: "threads" });
    expect(state.tabs.threads).toMatchObject({
      query: "keyboard",
      scrollOffset: 160,
      searchMode: "expanded",
    });
    state = workspaceTabsReducer(state, { type: "cancel" });
    expect(state.tabs.threads).toMatchObject({
      query: "",
      scrollOffset: 640,
      searchMode: "resting",
    });
    expect(state.tabs.pullRequests).toMatchObject({
      query: "navigation",
      scrollOffset: 240,
      searchMode: "active",
    });
  });
});

const mocks = vi.hoisted(() => ({
  split: false,
  floating: false,
  keyboardShowing: false,
  state: undefined as WorkspaceTabsState | undefined,
  openWorkspaceTab: (_tab: string) => {},
  workspaceAppBarScopeEnabled: undefined as boolean | undefined,
  routeName: "Home",
  lastAppBarOnBack: undefined as (() => void) | undefined,
  screen: { width: 400, height: 800 },
  screenListeners: new Set<() => void>(),
  backListeners: new Set<() => boolean>(),
  renderedViews: [] as Array<{
    readonly className?: string;
    readonly style: Record<string, unknown>;
  }>,
  renderedPressables: [] as Array<{
    readonly accessibilityLabel?: string;
    readonly style: Record<string, unknown>;
  }>,
}));

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map((entry) => flattenStyle(entry)));
  }
  return typeof style === "object" ? { ...(style as Record<string, unknown>) } : {};
}

vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAndroidFloatingTabs: () => mocks.floating,
  useAppearancePreferences: () => ({
    appearance: { baseFontSize: 16 },
    themeVariables: {
      "--color-primary": "#1b4ed8",
      "--color-primary-foreground": "#ffffff",
    },
  }),
}));
vi.mock("../../keyboard/useSoftKeyboardShowing", () => ({
  useSoftKeyboardShowing: () => mocks.keyboardShowing,
}));
vi.mock("@expo/ui/jetpack-compose", () => {
  const Slot = ({ children }: { readonly children?: ReactNode }) =>
    createElement("div", null, children);
  return {
    Box: Slot,
    ExtendedFloatingActionButton: Object.assign(Slot, { Icon: Slot, Text: Slot }),
    Icon: () => null,
    Text: Slot,
  };
});
vi.mock("@expo/ui/jetpack-compose/modifiers", () => ({
  defaultMinSize: () => null,
  fillMaxWidth: () => null,
  height: () => null,
  onSizeChanged: () => null,
  size: () => null,
}));
vi.mock("../../../components/ui/NativeThemeHost.android", () => ({
  NativeThemeHost: ({ children }: { readonly children?: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("../../../state/workspace", () => ({
  useWorkspaceState: () => ({ state: { hasConnections: true } }),
}));
vi.mock("react-native", () => ({
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      mocks.backListeners.add(listener);
      return { remove: () => mocks.backListeners.delete(listener) };
    },
  },
  Dimensions: {
    get: () => mocks.screen,
    addEventListener: (_event: string, listener: () => void) => {
      mocks.screenListeners.add(listener);
      return { remove: () => mocks.screenListeners.delete(listener) };
    },
  },
  I18nManager: { isRTL: false },
  Keyboard: { dismiss: () => undefined },
  Pressable: (props: {
    readonly accessibilityLabel?: string;
    readonly style?: unknown;
    readonly children?: ReactNode;
  }) => {
    mocks.renderedPressables.push({
      accessibilityLabel: props.accessibilityLabel,
      style: flattenStyle(props.style),
    });
    return createElement("button", null, props.children);
  },
  Platform: { OS: "android" },
  StyleSheet: { absoluteFill: {}, create: <T>(styles: T) => styles, flatten: flattenStyle },
  useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
  View: (props: {
    readonly className?: string;
    readonly style?: unknown;
    readonly children?: ReactNode;
  }) => {
    mocks.renderedViews.push({
      className: props.className,
      style: flattenStyle(props.style),
    });
    return createElement("div", null, props.children);
  },
}));
vi.mock("uniwind", () => ({
  useResolveClassNames: () => ({}),
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { readonly children?: ReactNode }) => createElement("div", null, children),
  },
  Easing: { bezier: () => (value: number) => value },
  useAnimatedStyle: (updater: () => Record<string, unknown>) => updater(),
  useSharedValue: <T>(initial: T) => {
    let value = initial;
    return {
      get value() {
        return value;
      },
      set value(next: T) {
        value = next;
      },
      get: () => value,
      set: (next: T) => {
        value = next;
      },
    };
  },
  withTiming: <T>(value: T) => value,
}));
vi.mock("../../../lib/appState", () => ({
  useReduceMotionEnabled: () => false,
}));
vi.mock("react-native-safe-area-context", async () => {
  const { createContext, useContext } = await import("react");
  const Context = createContext({ top: 0, right: 0, bottom: 24, left: 0 });
  return {
    SafeAreaInsetsContext: Context,
    useSafeAreaInsets: () => useContext(Context),
  };
});
vi.mock("../AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { usesSplitView: mocks.split },
    startNewTask: () => undefined,
  }),
}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => ({}),
  useRoute: () => ({ name: mocks.routeName }),
}));
vi.mock("../adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ openWorkspaceTab: mocks.openWorkspaceTab }),
}));
vi.mock("./navigation-tabs", () => ({
  useEnabledNavigationTabs: () => ["threads", "pullRequests", "usage"],
}));
vi.mock("./WorkspaceTabsContext", async () => {
  const { createContext, useContext } = await import("react");
  const Context = createContext<{
    readonly dispatch: () => undefined;
    readonly bottomClearance?: number;
  } | null>(null);
  return {
    WorkspaceTabsContext: Context,
    useWorkspaceTabs: () => ({ state: mocks.state, dispatch: () => undefined }),
    useWorkspaceTabControls: () =>
      useContext(Context) ?? { dispatch: () => undefined, bottomClearance: 16 },
    useWorkspaceTabsSelector: <A>(select: (state: WorkspaceTabsState) => A) =>
      mocks.state ? select(mocks.state) : undefined,
  };
});
vi.mock("./WorkspaceExtraTab", () => ({
  WorkspaceExtraTab: function UsageProbe() {
    const [tab, setTab] = useState("Limits");
    return createElement("button", { onClick: () => setTab("Usage") }, tab);
  },
}));
vi.mock("../../../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../../../components/ui/AppBar", () => ({
  AppBar: (props: { onBack?: (() => void) | undefined }) => {
    mocks.lastAppBarOnBack = props.onBack;
    return null;
  },
}));
vi.mock("../../../native/native-layout-metrics", () => ({
  useDeviceType: () => "phone",
}));
vi.mock("./useSystemWorkspaceTabBar", () => ({
  useCompactWorkspaceTabs: () => false,
}));
vi.mock("../../settings/useSettingsPageBack", () => ({
  useSettingsPageBack: () => () => undefined,
}));
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollViewBottomInset: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
  ScreenScrollViewSurface: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("../WorkspaceEmptyDetail", () => ({ WorkspaceEmptyDetail: () => null }));
vi.mock("../../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));
vi.mock("../../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ fabClearance: 64, iconSize: 24, scale: 1, fabSize: 56 }),
}));
vi.mock("../../home/HomeRouteScreen", () => ({ HomeRouteScreen: () => "list home" }));
vi.mock("../../home/phone/PhoneHome", () => ({ PhoneHome: () => "phone home" }));
vi.mock("../../pull-requests/PullRequestFilterMenuContext", () => ({
  PullRequestFilterMenuProvider: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("../../pull-requests/PullRequestsScreen", () => ({ PullRequestsScreen: () => null }));
vi.mock("../../issues/IssuesScreen", () => ({ IssuesScreen: () => null }));
vi.mock("./ListSearchToolbar.android", () => ({ ListSearchToolbar: () => null }));
vi.mock("./AndroidWorkspaceNavigation", () => ({
  AndroidWorkspaceNavigation: () => " with bar",
  FloatingWorkspaceTabs: () => null,
}));
vi.mock("./WorkspaceNoTabs", () => ({ WorkspaceNoTabs: () => null }));
vi.mock("../../../components/ui/Pane", () => ({ usePaneRole: () => "screen" }));
vi.mock("./AndroidWorkspaceSidebar.android", () => ({ AndroidWorkspaceSidebar: () => null }));
vi.mock("../../../components/ui/WorkspaceAppBar.android", () => ({
  WorkspaceAppBarScope: ({ enabled, children }: { enabled?: boolean; children: ReactNode }) => {
    mocks.workspaceAppBarScopeEnabled = enabled;
    return children;
  },
}));

function setup(split: boolean, floating: boolean, state = selected("usage")) {
  mocks.split = split;
  mocks.floating = floating;
  mocks.keyboardShowing = false;
  mocks.state = state;
  mocks.openWorkspaceTab = () => undefined;
  mocks.workspaceAppBarScopeEnabled = undefined;
  mocks.routeName = "Home";
  mocks.lastAppBarOnBack = undefined;
  mocks.screen = { width: 400, height: 800 };
  mocks.backListeners.clear();
  mocks.renderedViews.length = 0;
  mocks.renderedPressables.length = 0;
  const nodeRequire = NodeModule.createRequire(import.meta.url);
  const previousXmlExtension = nodeRequire.extensions[".xml"];
  nodeRequire.extensions[".xml"] = (module) => {
    module.exports = 1;
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return {
    [Symbol.dispose]: () => {
      if (previousXmlExtension) {
        nodeRequire.extensions[".xml"] = previousXmlExtension;
      } else {
        delete nodeRequire.extensions[".xml"];
      }
      vi.unstubAllGlobals();
    },
  };
}

function selected(tab: WorkspaceTab) {
  return workspaceTabsReducer(initialWorkspaceTabsState(), { type: "select", tab });
}

/** Android calls the newest listener first and stops at the first that handles Back. */
function pressBack() {
  return [...mocks.backListeners].reverse().some((listener) => listener());
}

it("Back from the Pulls tab returns to Threads instead of leaving the app", async () => {
  using _actEnvironment = setup(false, false, selected("pullRequests"));
  const opened: string[] = [];
  mocks.openWorkspaceTab = (tab) => opened.push(tab);
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  await act(async () => root.render(createElement(WorkspaceRootScreen)));

  expect(pressBack()).toBe(true);
  expect(opened).toEqual(["threads"]);
});

it("gives the phone Home to phone screens only, however narrow the window of a larger one", async () => {
  using _actEnvironment = setup(false, true, selected("threads"));
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  await act(async () => root.render(createElement(WorkspaceRootScreen)));
  // Android phones always keep the docked bottom bar even when floating tabs are enabled.
  expect(container.textContent).toBe("phone home with bar");

  // Unfolded, with the app still in a compact window (uses the floating pill again).
  await act(async () => {
    mocks.screen = { width: 690, height: 829 };
    for (const listener of mocks.screenListeners) listener();
  });
  expect(container.textContent).toBe("list home");
});

it("aligns split-view floating compose FAB with listPaneWidth and avoids doubling bottomClearance when nested disabled", async () => {
  using _actEnvironment = setup(true, true, selected("usage"));

  const paneWidth = 300;
  const expectedBarWidth = floatingTabsBarWidth(paneWidth, 0);
  const expectedMetrics = floatingTabsMetrics(4, 1, 56, expectedBarWidth);
  const expectedPosition = floatingTabsComposePosition(24, expectedMetrics.height, paneWidth);

  let observedClearance: number | undefined;
  let observedBottomInset: number | undefined;
  function Probe() {
    observedClearance = useContext(WorkspaceTabsContext)?.bottomClearance;
    observedBottomInset = useContext(SafeAreaInsetsContext)?.bottom;
    return null;
  }

  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  await act(async () =>
    root.render(
      createElement(
        AndroidHomeFabLayout,
        {
          sidebar: true,
          paneWidth,
          reserveSafeAreaBottom: true,
          onStartNewTask: () => undefined,
        },
        createElement(
          AndroidHomeFabLayout,
          {
            disabled: true,
            reserveSafeAreaBottom: true,
            onStartNewTask: () => undefined,
          },
          createElement(Probe),
        ),
      ),
    ),
  );

  const expectedClearance = 24 + FLOATING_TABS.bottom + FLOATING_TABS.edge + expectedMetrics.height;
  const fabContainer = mocks.renderedViews.find((view) => view.className === "absolute");
  expect(fabContainer?.style).toEqual({
    ...expectedPosition,
    left: 0,
    width: paneWidth - FLOATING_TABS.edge,
    bottom: 24 + FLOATING_TABS.bottom,
    height: expectedMetrics.height,
  });
  expect(fabContainer?.style.right).toBeUndefined();
  expect(mocks.renderedPressables).toContainEqual(
    expect.objectContaining({
      accessibilityLabel: "New thread",
      style: expect.objectContaining({ right: 0, width: expectedMetrics.height }),
    }),
  );
  // Narrow split panes still keep enough outer width for the unscaled 56dp native FAB.
  expect(floatingTabsComposePosition(24, 48, 60)).toEqual({
    left: 0,
    width: 56,
    bottom: 24 + FLOATING_TABS.bottom,
  });
  expect(observedClearance).toBe(expectedClearance);
  expect(observedBottomInset).toBe(expectedClearance);
});

it("hides the Android compose FAB while the soft keyboard is visible without dropping bottom clearance", async () => {
  using _actEnvironment = setup(true, true, selected("usage"));
  mocks.keyboardShowing = true;

  const paneWidth = 300;
  const expectedBarWidth = floatingTabsBarWidth(paneWidth, 0);
  const expectedMetrics = floatingTabsMetrics(4, 1, 56, expectedBarWidth);
  const expectedClearance = 24 + FLOATING_TABS.bottom + FLOATING_TABS.edge + expectedMetrics.height;

  let observedClearance: number | undefined;
  let observedBottomInset: number | undefined;
  function Probe() {
    observedClearance = useContext(WorkspaceTabsContext)?.bottomClearance;
    observedBottomInset = useContext(SafeAreaInsetsContext)?.bottom;
    return null;
  }

  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  await act(async () =>
    root.render(
      createElement(
        AndroidHomeFabLayout,
        {
          sidebar: true,
          paneWidth,
          reserveSafeAreaBottom: true,
          onStartNewTask: () => undefined,
        },
        createElement(Probe),
      ),
    ),
  );

  expect(mocks.renderedViews.find((view) => view.className === "absolute")).toBeUndefined();
  expect(mocks.renderedPressables).toHaveLength(0);
  expect(observedClearance).toBe(expectedClearance);
  expect(observedBottomInset).toBe(expectedClearance);
});

it("keeps Android phones on the standalone docked-bar FAB even when one-ui floating tabs are enabled", async () => {
  using _actEnvironment = setup(false, true, selected("threads"));
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  await act(async () =>
    root.render(
      createElement(
        SafeAreaInsetsContext.Provider,
        { value: { top: 0, right: 0, bottom: 0, left: 0 } },
        createElement(AndroidHomeFabLayout, {
          paneWidth: 360,
          onStartNewTask: () => undefined,
        }),
      ),
    ),
  );

  const fabContainer = mocks.renderedViews.find((view) => view.className === "absolute");
  expect(fabContainer?.style).toMatchObject({ right: 16, bottom: 16, height: 56 });
});

it("disables WorkspaceAppBarScope on Android phones for PR and Issue tabs so their Back buttons remain", async () => {
  for (const tab of ["pullRequests", "issues"] as const) {
    using _actEnvironment = setup(false, false, selected(tab));
    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    await act(async () => root.render(createElement(WorkspaceRootScreen)));
    expect(mocks.workspaceAppBarScopeEnabled).toBe(false);

    await act(async () => {
      mocks.screen = { width: 690, height: 829 };
      for (const listener of mocks.screenListeners) listener();
    });
    expect(mocks.workspaceAppBarScopeEnabled).toBe(true);
  }
});

it("tracks standalone SettingsArchive pushed from Home/More separately from the Settings tab", () => {
  const stateOf = (names: readonly string[]) =>
    ({
      index: names.length - 1,
      routes: names.map((name, i) => ({ key: `${name}-${i}`, name })),
    }) as Parameters<typeof androidStandaloneArchiveOpen>[0];

  expect(androidStandaloneArchiveOpen(stateOf(["Home", "SettingsArchive"]))).toBe(true);
  expect(androidWorkspaceSettingsOpen(stateOf(["Home", "SettingsArchive"]))).toBe(false);

  expect(androidStandaloneArchiveOpen(stateOf(["Home", "Settings", "SettingsArchive"]))).toBe(
    false,
  );
  expect(androidWorkspaceSettingsOpen(stateOf(["Home", "Settings", "SettingsArchive"]))).toBe(true);

  expect(androidStandaloneArchiveOpen(stateOf(["Home", "SettingsArchive", "Thread"]))).toBe(false);
  expect(androidStandaloneArchiveOpen(stateOf(["Home", "SettingsArchive", "RoomChat"]))).toBe(
    false,
  );
  expect(
    androidWorkspaceSettingsOpen(stateOf(["Home", "Settings", "SettingsArchive", "RoomChat"])),
  ).toBe(false);
  expect(androidStandaloneArchiveOpen(stateOf(["Home", "SettingsLegal"]))).toBe(false);
  expect(androidWorkspaceSettingsOpen(stateOf(["Home", "SettingsLegal"]))).toBe(false);
});

it("hides the Back arrow on SettingsScreen workspace roots and keeps it on subpages", async () => {
  using _actEnvironment = setup(false, false, selected("usage"));
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

  const renderSettings = (props: { title: string; workspaceRoot?: boolean }) =>
    createElement(SettingsScreen, props as Parameters<typeof SettingsScreen>[0], null);

  mocks.routeName = "Home";
  await act(async () => root.render(renderSettings({ title: "Usage", workspaceRoot: true })));
  expect(mocks.lastAppBarOnBack).toBeUndefined();

  mocks.routeName = "Settings";
  await act(async () => root.render(renderSettings({ title: "Settings", workspaceRoot: true })));
  expect(mocks.lastAppBarOnBack).toBeUndefined();

  mocks.routeName = "SettingsAppearance";
  await act(async () => root.render(renderSettings({ title: "Appearance" })));
  expect(typeof mocks.lastAppBarOnBack).toBe("function");
});
