// oxlint-disable t3code/no-mock-soup-in-tests -- ComposerSurface imports RN primitives alongside the pure inset helper.
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false },
  Platform: { OS: "android", isPad: false },
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: "View",
    createAnimatedComponent: (component: unknown) => component,
  },
  FadeIn: { delay: () => ({ duration: () => ({ reduceMotion: () => undefined }) }) },
  ReduceMotion: { System: "system" },
  useAnimatedReaction: () => {},
  useAnimatedStyle: (fn: () => unknown) => fn(),
  useDerivedValue: (fn: () => unknown) => ({ value: fn(), get: fn }),
  useSharedValue: (initial: unknown) => ({ value: initial, get: () => initial, set: () => {} }),
  withTiming: (value: unknown) => value,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../features/layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../features/layout/workspace/useSystemWorkspaceTabBar", () => ({
  useSidebarWorkspaceTabs: () => "none",
}));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAndroidFloatingTabs: () => false,
}));
vi.mock("../native/native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useDuoBottomBarInset: () => undefined,
  useNativeLayoutMetrics: () => null,
}));
vi.mock("../lib/useUniwindTheme", () => ({
  useUniwindTheme: () => ({ "--color-composer-surface": "#111", "--color-foreground": "#fff" }),
}));
vi.mock("./ui/GlassSurface", () => ({
  GlassSurface: () => null,
}));

import { resolveComposerBottomInset } from "./ComposerSurface";

describe("resolveComposerBottomInset", () => {
  it("uses positive Android bottom insets directly", () => {
    expect(
      resolveComposerBottomInset({
        platformOs: "android",
        isPad: false,
        windowBottomSafeArea: undefined,
        insetsBottom: 24,
        cachedAndroidBottomInset: 48,
        bottomBarInset: undefined,
        usesSplitView: false,
        hasSidebarTabBar: false,
      }),
    ).toBe(24);
  });

  it("reuses cached positive Android inset when safe area transiently reports 0", () => {
    expect(
      resolveComposerBottomInset({
        platformOs: "android",
        isPad: false,
        windowBottomSafeArea: undefined,
        insetsBottom: 0,
        cachedAndroidBottomInset: 24,
        bottomBarInset: undefined,
        usesSplitView: false,
        hasSidebarTabBar: false,
      }),
    ).toBe(24);
  });

  it("keeps the 12dp floor on Android when both current and cached insets are 0", () => {
    expect(
      resolveComposerBottomInset({
        platformOs: "android",
        isPad: false,
        windowBottomSafeArea: undefined,
        insetsBottom: 0,
        cachedAndroidBottomInset: 0,
        bottomBarInset: undefined,
        usesSplitView: false,
        hasSidebarTabBar: false,
      }),
    ).toBe(12);
  });

  it("preserves iOS window safe area precedence and iPad split alignment", () => {
    expect(
      resolveComposerBottomInset({
        platformOs: "ios",
        isPad: false,
        windowBottomSafeArea: 34,
        insetsBottom: 83,
        cachedAndroidBottomInset: 24,
        bottomBarInset: undefined,
        usesSplitView: false,
        hasSidebarTabBar: false,
      }),
    ).toBe(34);

    expect(
      resolveComposerBottomInset({
        platformOs: "ios",
        isPad: true,
        windowBottomSafeArea: 20,
        insetsBottom: 20,
        bottomBarInset: undefined,
        usesSplitView: true,
        hasSidebarTabBar: true,
      }),
    ).toBe(6);
  });
});
