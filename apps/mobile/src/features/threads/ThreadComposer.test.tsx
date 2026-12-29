// oxlint-disable t3code/no-mock-soup-in-tests -- Only native leaf primitives are mocked; the composer tap guard hook and phone Stop/Resume button run for real.
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const latest = vi.hoisted(() => ({
  onPress: null as null | (() => void),
  disabled: false,
}));

vi.mock("react-native", () => ({
  View: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  Pressable: (props: {
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
  }) => {
    latest.onPress = props.onPress ?? null;
    latest.disabled = props.disabled === true;
    return (
      <button
        type="button"
        aria-label={props.accessibilityLabel}
        disabled={props.disabled}
        onClick={props.onPress}
      >
        {props.children}
      </button>
    );
  },
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  },
  interpolate: (value: number) => value,
  useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
  useSharedValue: <T,>(initial: T) => ({ get: () => initial, set: () => {} }),
  withSpring: <T,>(value: T) => value,
}));
vi.mock("../../lib/appState", () => ({
  useReduceMotionEnabled: () => false,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/phone/phoneTheme", () => ({
  FAST_SPRING: {},
  tapHaptic: vi.fn(),
  usePhoneColors: () => ({
    text: "#000",
    primary: "#00f",
    onPrimary: "#fff",
    surface: "#fff",
  }),
}));
vi.mock("../../components/phone/usePressMorph", () => ({
  usePressMorph: () => ({
    pressed: { get: () => 0, set: () => {} },
    onPressIn: () => {},
    onPressOut: () => {},
    style: {},
  }),
}));

import { PhoneComposerAction } from "../../components/phone/PhoneComposerAction";
import { DOUBLE_TAP_MS } from "./composerSendPresentation";
import { PhoneComposerStopOrResume, useComposerSubmitGuard } from "./composerPrimaryAction";

function ComposerActionHarness(props: {
  readonly phone: boolean;
  readonly showStopAction: boolean;
  readonly showResumeAction: boolean;
  readonly composerDraftKey: string;
  readonly canOperateThread?: boolean;
  readonly resumingQueue?: boolean;
  readonly onSend: () => void;
  readonly onStop: () => void;
  readonly onResume: () => void;
  readonly registerKeyboardSubmit: (submit: () => void) => void;
}) {
  const { stopGuard, draftGuard, guardDraftSubmit } = useComposerSubmitGuard({
    phone: props.phone,
    showStopAction: props.showStopAction,
    composerDraftKey: props.composerDraftKey,
  });
  const submitDraft = () => guardDraftSubmit(props.onSend);
  props.registerKeyboardSubmit(submitDraft);
  if (props.phone && (props.showStopAction || props.showResumeAction)) {
    return (
      <PhoneComposerStopOrResume
        mode={props.showStopAction ? "stop" : "resume"}
        canOperateThread={props.canOperateThread ?? true}
        resumingQueue={props.resumingQueue ?? false}
        stopGuard={stopGuard}
        draftGuard={draftGuard}
        onStopThread={props.onStop}
        onResumeQueue={props.onResume}
      />
    );
  }
  return (
    <PhoneComposerAction
      accessibilityLabel="Send"
      icon="arrow.up"
      disabled={draftGuard.active}
      onPress={() => void submitDraft()}
    />
  );
}

async function createHarness() {
  const reactGlobal = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
  };
  const previous = reactGlobal.IS_REACT_ACT_ENVIRONMENT;
  reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let keyboardSubmit = () => {};
  const onSend = vi.fn();
  const onStop = vi.fn();
  const onResume = vi.fn();
  const render = async (state: {
    phone: boolean;
    showStopAction: boolean;
    showResumeAction: boolean;
    composerDraftKey: string;
  }) => {
    await act(async () =>
      root.render(
        <ComposerActionHarness
          {...state}
          onSend={onSend}
          onStop={onStop}
          onResume={onResume}
          registerKeyboardSubmit={(submit) => {
            keyboardSubmit = submit;
          }}
        />,
      ),
    );
  };
  const button = () => host.querySelector("button")!;
  const unmount = async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      host.remove();
      reactGlobal.IS_REACT_ACT_ENVIRONMENT = previous;
    }
  };
  return {
    onSend,
    onStop,
    onResume,
    render,
    button,
    pressKeyboardSubmit: () => act(async () => keyboardSubmit()),
    pressButtonRaw: () => act(async () => latest.onPress?.()),
    unmount,
  };
}

describe("ThreadComposer phone tap guard and primary action", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends immediately on a normal tap, then guards Stop for 600 ms", async () => {
    const h = await createHarness();
    try {
      await h.render({
        phone: true,
        showStopAction: false,
        showResumeAction: false,
        composerDraftKey: "thread-a",
      });
      expect(h.button().disabled).toBe(false);
      await act(async () => h.button().click());
      expect(h.onSend).toHaveBeenCalledTimes(1);

      await h.render({
        phone: true,
        showStopAction: true,
        showResumeAction: false,
        composerDraftKey: "thread-a",
      });
      expect(h.button().getAttribute("aria-label")).toBe("Stop agent");
      expect(h.button().disabled).toBe(true);
      await h.pressButtonRaw();
      expect(h.onStop).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(DOUBLE_TAP_MS - 1);
      });
      expect(h.button().disabled).toBe(true);
      await h.pressButtonRaw();
      expect(h.onStop).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(h.button().disabled).toBe(false);
      await act(async () => h.button().click());
      expect(h.onStop).toHaveBeenCalledTimes(1);
    } finally {
      await h.unmount();
    }
  });

  it("blocks rapid Resume taps and hardware keyboard submits after saving a queued edit, then restores after 600 ms", async () => {
    const h = await createHarness();
    try {
      // Editing a queued message.
      await h.render({
        phone: true,
        showStopAction: false,
        showResumeAction: false,
        composerDraftKey: "queued-edit-1",
      });
      // Saving switches back to the empty normal draft while the queue is paused.
      await h.render({
        phone: true,
        showStopAction: false,
        showResumeAction: true,
        composerDraftKey: "normal",
      });
      expect(h.button().getAttribute("aria-label")).toBe("Resume thread");
      expect(h.button().disabled).toBe(true);
      await h.pressButtonRaw();
      await h.pressKeyboardSubmit();
      expect(h.onResume).not.toHaveBeenCalled();
      expect(h.onSend).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(DOUBLE_TAP_MS);
      });
      expect(h.button().disabled).toBe(false);
      await act(async () => h.button().click());
      await h.pressKeyboardSubmit();
      expect(h.onResume).toHaveBeenCalledTimes(1);
      expect(h.onSend).toHaveBeenCalledTimes(1);
    } finally {
      await h.unmount();
    }
  });

  it("clears the guard when unfolding and does not re-arm 600 ms when refolding", async () => {
    const h = await createHarness();
    try {
      await h.render({
        phone: true,
        showStopAction: false,
        showResumeAction: false,
        composerDraftKey: "queued-edit-1",
      });
      await h.render({
        phone: true,
        showStopAction: false,
        showResumeAction: true,
        composerDraftKey: "normal",
      });
      expect(h.button().disabled).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      // Unfold to tablet layout mid-window.
      await h.render({
        phone: false,
        showStopAction: false,
        showResumeAction: true,
        composerDraftKey: "normal",
      });
      expect(h.button().disabled).toBe(false);

      // Refold with the same draft key: must remain immediately enabled.
      await h.render({
        phone: true,
        showStopAction: false,
        showResumeAction: true,
        composerDraftKey: "normal",
      });
      expect(h.button().disabled).toBe(false);
      await act(async () => h.button().click());
      expect(h.onResume).toHaveBeenCalledTimes(1);

      // Switching drafts while unfolded also stays unguarded on refold.
      await h.render({
        phone: false,
        showStopAction: false,
        showResumeAction: false,
        composerDraftKey: "other-a",
      });
      await h.render({
        phone: false,
        showStopAction: false,
        showResumeAction: false,
        composerDraftKey: "other-b",
      });
      await h.render({
        phone: true,
        showStopAction: false,
        showResumeAction: false,
        composerDraftKey: "other-b",
      });
      expect(h.button().disabled).toBe(false);
      await h.pressKeyboardSubmit();
      expect(h.onSend).toHaveBeenCalledTimes(1);

      // Subsequent switch while on phone arms a fresh 600 ms window.
      await h.render({
        phone: true,
        showStopAction: false,
        showResumeAction: false,
        composerDraftKey: "other-c",
      });
      expect(h.button().disabled).toBe(true);
    } finally {
      await h.unmount();
    }
  });
});
