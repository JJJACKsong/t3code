// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import type { MenuAction } from "@react-native-menu/menu";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const device = vi.hoisted(() => ({
  phone: true,
  reduceMotion: false,
  dismissKeyboard: vi.fn(),
  back: null as (() => boolean) | null,
  springs: [] as unknown[],
  springConfigs: [] as Array<{ target: number; config?: Record<string, number> }>,
  swipe: null as ((event: object) => void) | null,
  sheetPan: null as null | {
    update?: (event: { translationY: number }) => void;
    end?: (event: { translationY: number; velocityY: number }, success: boolean) => void;
    finalize?: (event: object, success: boolean) => void;
  },
}));

vi.mock("react-native", async () => {
  const { useLayoutEffect, useRef } = await import("react");
  interface Props {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly disabled?: boolean;
    readonly onPress?: () => void;
    readonly onLayout?: (event: unknown) => void;
    readonly ref?: { current: unknown };
  }
  const frame = { x: 0, y: 0, width: 300, height: 52 };
  const View = (
    props: Props & {
      readonly pointerEvents?: string;
      readonly accessibilityViewIsModal?: boolean;
      readonly importantForAccessibility?: string;
      readonly accessibilityElementsHidden?: boolean;
    },
  ) => {
    const onLayout = useRef(props.onLayout);
    useLayoutEffect(() => {
      if (props.ref) {
        props.ref.current = {
          measureInWindow: (report: (...sides: number[]) => void) =>
            report(frame.x, frame.y, frame.width, frame.height),
        };
      }
      onLayout.current?.({ nativeEvent: { layout: frame } });
    }, [props.ref]);
    return (
      <div
        aria-label={props.accessibilityLabel}
        data-pointer-events={props.pointerEvents}
        data-modal={
          props.accessibilityViewIsModal === undefined
            ? undefined
            : String(props.accessibilityViewIsModal)
        }
        data-a11y={props.importantForAccessibility}
        aria-hidden={props.accessibilityElementsHidden}
      >
        {props.children}
      </div>
    );
  };
  return {
    AccessibilityInfo: { announceForAccessibility: () => {} },
    ActivityIndicator: () => null,
    Keyboard: { dismiss: device.dismissKeyboard },
    Modal: ({ children }: Props) => <div data-window>{children}</div>,
    Platform: { OS: "android" },
    Pressable: (props: Props) => (
      <div role="button" aria-label={props.accessibilityLabel} onClick={props.onPress}>
        <View ref={props.ref}>{props.children}</View>
      </div>
    ),
    ScrollView: ({ children }: Props) => <div>{children}</div>,
    StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles, hairlineWidth: 1 },
    Text: ({ children }: Props) => <span>{children}</span>,
    TextInput: (props: { accessibilityLabel?: string; defaultValue?: string }) => (
      <input aria-label={props.accessibilityLabel} defaultValue={props.defaultValue} />
    ),
    useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
    View,
  };
});
vi.mock("react-native-reanimated", async () => {
  const { useState } = await import("react");
  return {
    default: {
      View: (await import("react-native")).View,
      createAnimatedComponent: (component: unknown) => component,
    },
    cancelAnimation: () => {},
    Easing: { cubic: null, out: () => null },
    FadeOut: { duration: () => ({ reduceMotion: () => undefined }) },
    interpolate: () => 0,
    ReduceMotion: { System: "system" },
    runOnJS: (callback: unknown) => callback,
    useAnimatedStyle: () => ({}),
    // A spring here never arrives, as one that is cut short does not.
    useSharedValue: (initial: unknown) =>
      useState(() => {
        let value = initial;
        return {
          value: 0,
          get: () => value,
          set: (next: unknown) => {
            device.springs.push(next);
            value = typeof next === "boolean" ? next : 0.5;
          },
        };
      })[0],
    withSequence: () => "sequence",
    withSpring: (target: number, config?: Record<string, number>) => {
      device.springConfigs.push({ target, ...(config ? { config } : {}) });
      return target;
    },
    withTiming: (target: number) => target,
  };
});
vi.mock("react-native-gesture-handler", () => {
  const Slot = ({ children }: { readonly children?: ReactNode }) => children;
  return {
    Gesture: {
      Pan: () => {
        const handlers: NonNullable<typeof device.sheetPan> = {};
        const builder = {
          enabled: () => builder,
          activeOffsetY: () => builder,
          failOffsetX: () => builder,
          onUpdate: (fn: (event: { translationY: number }) => void) => {
            handlers.update = fn;
            return builder;
          },
          onEnd: (
            fn: (event: { translationY: number; velocityY: number }, success: boolean) => void,
          ) => {
            handlers.end = fn;
            return builder;
          },
          onFinalize: (fn: (event: object, success: boolean) => void) => {
            handlers.finalize = fn;
            device.sheetPan = handlers;
            return builder;
          },
        };
        return builder;
      },
    },
    GestureDetector: Slot,
    GestureHandlerRootView: Slot,
    ScrollView: Slot,
    usePanGesture: (pan: { readonly onDeactivate: (event: object) => void }) => {
      device.swipe = pan.onDeactivate;
    },
  };
});
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null }));
vi.mock("../../lib/useHoverGesture", () => ({ useHoverGesture: () => ({}) }));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: (select: (state: object) => unknown) =>
    select({ isVisible: true, height: 300 }),
  useReanimatedKeyboardAnimation: () => ({ height: { get: () => 0 } }),
}));
vi.mock("react-native-safe-area-context", async () => {
  const { createContext, use } = await import("react");
  const Bottom = createContext(0);
  return {
    SafeAreaProvider: ({ children }: { children: ReactNode }) => (
      <Bottom value={48}>{children}</Bottom>
    ),
    useSafeAreaInsets: () => ({ top: 0, bottom: use(Bottom), left: 0, right: 0 }),
  };
});
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("../../features/layout/useAndroidPhone", () => ({ useAndroidPhone: () => device.phone }));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => device.reduceMotion }));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: (active: boolean, onBack: () => boolean) => {
    if (active) device.back = onBack;
  },
}));
vi.mock("./phoneTheme", () => ({
  CONTROL_FONT_SCALE: 1.3,
  DISMISS_SPRING: {},
  FAST_SPRING: {},
  ROW_GAP: 3,
  SLOW_SPRING: {},
  rowCorners: () => ({}),
  tapHaptic: () => {},
  usePhoneColors: () => ({
    primary: "#000000",
    scrim: "#00000080",
    surface: "#ffffff",
    text: "#000000",
    textMuted: "#666666",
  }),
  usePhoneTextSize: () => () => ({}),
}));
vi.mock("../../native/window-hinge-context", async () => ({
  WindowHingeContext: (await import("react")).createContext(null),
}));
vi.mock("../ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, menuWidth: 250, menuItemHeight: 48 }),
}));
vi.mock("../ui/OverlayPortal", () => ({
  OverlayPortal: ({ children }: { readonly children?: ReactNode }) => children,
}));
vi.mock("../ui/MenuPopup", () => ({
  MenuPopup: (props: { readonly actions: ReadonlyArray<MenuAction> }) =>
    props.actions.map((action) => <p key={action.title}>{action.title}</p>),
}));
vi.mock("../ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../ui/AppSymbol.android", () => ({ isAppSymbolName: () => false }));
vi.mock("../ui/useControlTheme", () => ({ useControlTheme: () => ({ colorScheme: "light" }) }));
vi.mock("../ui/GlassSurface", () => ({ GlassSurface: () => null }));
vi.mock("../ui/IconButton", () => ({ IconButton: () => null }));
vi.mock("../ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../ui/RadioIndicator", () => ({ RadioIndicator: () => null }));
vi.mock("../ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("./SelectedCheck", () => ({ SelectedCheck: () => null }));
vi.mock("./PhoneRow", () => ({ SectionTitle: () => null }));

import { BranchNamingSettings } from "../../features/settings/components/BranchNamingSettings";
import { AndroidAnchoredMenu } from "../ui/AndroidAnchoredMenu.android";
import { Toast } from "../ui/Toast";
import { PhoneChip } from "./PhoneChip";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PhoneSheetWindow } from "./PhoneSheetWindow";
import { FabSuppressionContext } from "../../features/home/FabScrollContext";
import { PhoneSheetLayer } from "./PhoneSheet";
import { PhoneSnackbar } from "./PhoneSnackbar";

let root: Root;
let page: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  device.phone = true;
  device.reduceMotion = false;
  device.back = null;
  device.sheetPan = null;
  device.springs.length = 0;
  device.springConfigs.length = 0;
  device.dismissKeyboard.mockClear();
  page = document.createElement("div");
  document.body.append(page);
  root = createRoot(page);
});

afterEach(() => {
  act(() => root.unmount());
  page.remove();
  vi.unstubAllGlobals();
});

const show = (node: ReactNode) => act(() => root.render(node));
const press = (label: string) => {
  const button = [...page.querySelectorAll<HTMLElement>("[role=button]")].findLast(
    (candidate) =>
      candidate.getAttribute("aria-label") === label || candidate.textContent === label,
  );
  if (!button) throw new Error(`No button "${label}"`);
  act(() => button.click());
};

it("keeps what is typed in a settings row when the phone is unfolded and folded again", () => {
  const settings = () => (
    <BranchNamingSettings
      mode="static"
      prefix="old"
      instructions=""
      disabled={{ mode: false, prefix: false, instructions: false }}
      onChange={() => {}}
    />
  );
  show(settings());
  const input = page.querySelector("input")!;
  input.value = "typed";
  for (const phone of [false, true]) {
    device.phone = phone;
    show(settings());
    expect(page.querySelector("input")).toBe(input);
    expect(input.value).toBe("typed");
  }
});

const menu = () => (
  <AndroidAnchoredMenu
    title="Attach"
    actions={[
      { id: "photo", title: "Photo" },
      { id: "more", title: "More kinds", subactions: [{ id: "scan", title: "Scan" }] },
    ]}
  >
    {(open) => (
      <div role="button" aria-label="Open" onClick={open}>
        <input />
      </div>
    )}
  </AndroidAnchoredMenu>
);

it("keeps an open submenu and its trigger when the phone is unfolded", () => {
  show(menu());
  const input = page.querySelector("input");
  press("Open");
  press("More kinds");
  expect(page.textContent).toContain("Scan");

  device.phone = false;
  show(menu());
  expect(page.textContent).toContain("Scan");
  expect(page.textContent).not.toContain("Photo");
  expect(page.querySelector("input")).toBe(input);
});

it("leaves the keyboard alone when a menu closes, and goes back one level at a time", () => {
  show(menu());
  press("Open");
  press("More kinds");
  act(() => void device.back!());
  expect(page.textContent).toContain("Photo");
  expect(page.textContent).not.toContain("Scan");

  vi.useFakeTimers();
  try {
    act(() => void device.back!());
    act(() => void vi.runAllTimers());
  } finally {
    vi.useRealTimers();
  }
  expect(page.textContent).not.toContain("Photo");
  expect(device.dismissKeyboard).not.toHaveBeenCalled();
});

it("measures a sheet window independently of the workspace pane's zero bottom inset", () => {
  function BottomInset() {
    return <output>{useSafeAreaInsets().bottom}</output>;
  }
  show(
    <>
      <BottomInset />
      <PhoneSheetWindow open label="New task" onClose={() => {}}>
        <BottomInset />
      </PhoneSheetWindow>
    </>,
  );
  expect(page.querySelector("output")?.textContent).toBe("0");
  expect(page.querySelector("[data-window] output")?.textContent).toBe("48");
});

it("closes the keyboard of a sheet that is typed into", () => {
  const sheet = (open: boolean) => (
    <PhoneSheetLayer open={open} label="Reply" closesKeyboard onClose={() => {}}>
      <input />
    </PhoneSheetLayer>
  );
  show(sheet(true));
  expect(device.dismissKeyboard).not.toHaveBeenCalled();
  show(sheet(false));
  expect(device.dismissKeyboard).toHaveBeenCalledOnce();
});

it("uses a calm open spring, swallows exit taps, supports immediateExit, and honors reduceMotion", () => {
  const onClose = vi.fn();
  const sheet = (open: boolean, immediateExit = false) => (
    <PhoneSheetLayer open={open} immediateExit={immediateExit} label="More" onClose={onClose}>
      <p>Sheet content</p>
    </PhoneSheetLayer>
  );
  show(sheet(true));
  const openSpring = device.springConfigs[0]!;
  expect(openSpring.target).toBe(1);
  expect(openSpring.config?.stiffness).toBe(380);
  expect(openSpring.config?.damping).toBeCloseTo(2 * 0.9 * Math.sqrt(380), 4);

  // Closing normally keeps the outer layer swallowing taps, while disabling inner card and a11y.
  show(sheet(false));
  expect(page.textContent).toContain("Sheet content");
  const outer = page.querySelector<HTMLElement>("[data-modal]")!;
  expect(outer.getAttribute("data-pointer-events")).toBe("auto");
  expect(outer.getAttribute("data-modal")).toBe("false");
  expect(outer.getAttribute("data-a11y")).toBe("no-hide-descendants");
  expect(outer.getAttribute("aria-hidden")).toBe("true");
  const card = page.querySelector<HTMLElement>('[aria-label="More"]')!;
  expect(card.getAttribute("data-pointer-events")).toBe("none");
  expect(card.getAttribute("data-a11y")).toBe("no-hide-descendants");
  expect(card.getAttribute("aria-hidden")).toBe("true");
  press("Close");
  expect(onClose).not.toHaveBeenCalled();

  // Handing off immediately unmounts right away with no leftover scrim.
  show(sheet(true));
  show(sheet(false, true));
  expect(page.textContent).not.toContain("Sheet content");

  // Reduced motion skips springs and closes immediately.
  device.springConfigs.length = 0;
  device.reduceMotion = true;
  show(sheet(true));
  expect(device.springConfigs).toEqual([]);
  expect(page.textContent).toContain("Sheet content");
  show(sheet(false));
  expect(page.textContent).not.toContain("Sheet content");
});

it("holds the home FAB lease through exit, reopening and an immediate handoff", () => {
  vi.useFakeTimers();
  try {
    let leases = 0;
    const acquire = () => {
      leases += 1;
      return () => {
        leases -= 1;
      };
    };
    const overlay = (first: boolean, second = false) => (
      <FabSuppressionContext value={acquire}>
        <PhoneSheetLayer open={first} immediateExit={second} label="More" onClose={() => {}}>
          <p>More</p>
        </PhoneSheetLayer>
        <PhoneSheetLayer open={second} label="Filter" onClose={() => {}}>
          <p>Filter</p>
        </PhoneSheetLayer>
      </FabSuppressionContext>
    );
    show(overlay(true));
    show(overlay(false));
    expect(leases).toBe(1);
    show(overlay(true));
    act(() => void vi.runAllTimers());
    expect(leases).toBe(1);
    show(overlay(false, true));
    expect(page.textContent).toBe("Filter");
    expect(leases).toBe(1);
    show(overlay(false));
    expect(leases).toBe(1);
    act(() => void vi.runAllTimers());
    expect(page.textContent).toBe("");
    expect(leases).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("supports dragging a sheet handle down to dismiss, springing back below threshold, and instant close under reduceMotion", () => {
  const onClose = vi.fn();
  show(
    <PhoneSheetLayer open label="DragSheet" onClose={onClose}>
      <p>Body</p>
    </PhoneSheetLayer>,
  );
  // Short slow drag bounces back instead of dismissing.
  device.springConfigs.length = 0;
  act(() => {
    device.sheetPan?.update?.({ translationY: 10 });
    device.sheetPan?.end?.({ translationY: 10, velocityY: 50 }, true);
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(device.springConfigs.some((call) => call.target === 0)).toBe(true);

  device.springConfigs.length = 0;
  act(() => {
    device.sheetPan?.update?.({ translationY: 120 });
    device.sheetPan?.end?.({ translationY: 120, velocityY: 1000 }, false);
    device.sheetPan?.finalize?.({}, false);
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(device.springConfigs.map((call) => call.target)).toEqual([0]);

  // Fast downward flick dismisses once.
  device.springConfigs.length = 0;
  act(() => {
    device.sheetPan?.update?.({ translationY: 32 });
    device.sheetPan?.end?.({ translationY: 32, velocityY: 900 }, true);
    device.sheetPan?.end?.({ translationY: 48, velocityY: 1000 }, true);
  });
  expect(onClose).toHaveBeenCalledOnce();
  expect(device.springConfigs.some((call) => call.target > 0)).toBe(true);

  // A parent that declined the request leaves the next drag usable.
  act(() => device.sheetPan?.end?.({ translationY: 120, velocityY: 0 }, true));
  expect(onClose).toHaveBeenCalledTimes(2);

  // Under reduceMotion, drag past threshold closes immediately without springs.
  onClose.mockClear();
  device.reduceMotion = true;
  show(
    <PhoneSheetLayer open label="DragSheet" onClose={onClose}>
      <p>Body</p>
    </PhoneSheetLayer>,
  );
  device.springConfigs.length = 0;
  act(() => {
    device.sheetPan?.end?.({ translationY: 120, velocityY: 0 }, true);
  });
  expect(onClose).toHaveBeenCalledOnce();
  expect(device.springConfigs).toEqual([]);
});

it("puts a swiped notice away though its slide is cut short or its page is left", () => {
  const onDismiss = vi.fn();
  const swipe = () =>
    act(() => device.swipe!({ canceled: false, translationX: 200, velocityX: 900 }));
  vi.useFakeTimers();
  try {
    show(<Toast message="Sent" dismissMode="swipe" onDismiss={onDismiss} />);
    swipe();
    act(() => void vi.advanceTimersByTime(300));
    expect(onDismiss).toHaveBeenCalledOnce();
    swipe();
    show(null);
    act(() => void vi.runAllTimers());
    expect(onDismiss).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("tells the list how much room a message takes", () => {
  const onHeight = vi.fn();
  show(<PhoneSnackbar message="Update ready" onCollapsedHeightChange={onHeight} />);
  expect(onHeight).toHaveBeenCalledExactlyOnceWith(52);
});

it("rounds a chip again when it is left before it finished turning square", () => {
  const chip = (selected: boolean) => (
    <PhoneChip label="All" selected={selected} onPress={() => {}} />
  );
  show(chip(false));
  expect(device.springs).toEqual([]);
  show(chip(true));
  device.springs.length = 0;
  show(chip(false));
  expect(device.springs).toEqual([0]);
});
