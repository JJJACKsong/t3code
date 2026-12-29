// oxlint-disable t3code/no-mock-soup-in-tests -- Node cannot load the native parts; which machine a task belongs to is decided for real.
import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { makeRawThreadShell } from "../../../test-fixtures";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  create: vi.fn(
    async (
      _board: { label: string },
      _line: string,
      _repo: string,
      _callbacks?: {
        onStart?: () => void;
        onSettled?: (outcome: "created" | "failed" | "interrupted") => void;
      },
    ) => {
      _callbacks?.onStart?.();
      return "created";
    },
  ),
  forget: vi.fn(),
  clearError: vi.fn(),
  dismissNotice: vi.fn(),
  runAtomCommand: vi.fn(),
  useRealCreateTask: false,
  actionPress: () => {},
  notice: null as null | {
    message: string;
    closed?: { row: { key: string; board: { environmentId: string } }; at: string };
  },
  submitting: false,
  error: null as string | null,
  scrollTo: vi.fn(),
  scrollHandlers: {} as {
    onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void;
    onContentSizeChange?: (w: number, h: number) => void;
    onScroll?: (e: { nativeEvent: { contentOffset: { y: number } } }) => void;
    onScrollBeginDrag?: () => void;
  },
  search: {} as {
    query: string;
    onChange: (query: string) => void;
    onClose: () => void;
  },
  sheetClose: () => {},
  sections: null as null | {
    folds: { parked: boolean; done: boolean };
    foldsLocked?: boolean;
    onFold: (folds: { parked: boolean; done: boolean }) => void;
    onClear: () => void;
  },
  phases: { mac: "connected", mini: "connected" } as Record<string, string>,
  environmentIds: ["mac", "mini"] as Array<string>,
  slot: ({ children }: { children?: ReactNode }) => children,
  button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));

vi.mock("react-native", async () => {
  const { useImperativeHandle } = await import("react");
  return {
    Keyboard: { dismiss: () => {}, isVisible: () => false },
    ScrollView: (props: {
      children?: ReactNode;
      ref?: unknown;
      horizontal?: boolean;
      onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void;
      onContentSizeChange?: (w: number, h: number) => void;
      onScroll?: (e: { nativeEvent: { contentOffset: { y: number } } }) => void;
      onScrollBeginDrag?: () => void;
    }) => {
      useImperativeHandle(props.ref as never, () => ({ scrollTo: mocks.scrollTo }));
      if (!props.horizontal) {
        mocks.scrollHandlers = {
          onLayout: props.onLayout,
          onContentSizeChange: props.onContentSizeChange,
          onScroll: props.onScroll,
          onScrollBeginDrag: props.onScrollBeginDrag,
        };
      }
      return props.children;
    },
    View: mocks.slot,
  };
});
vi.mock("react-native-reanimated", () => ({ LayoutAnimationConfig: mocks.slot }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ canGoBack: () => false }),
}));
vi.mock("../../settings/settings-navigation", () => ({ openSettings: () => {} }));
vi.mock("../../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../../components/phone/OfflineBar", () => ({
  OfflineBar: () => null,
  OfflinePage: () => null,
  TroubleBar: ({ text }: { text: string }) => <p>{text}</p>,
}));
vi.mock("../../../components/phone/PhoneChip", () => ({ PhoneChip: mocks.button }));
vi.mock("../../../components/phone/PhoneIconButton", () => ({
  PhoneIconButton: (props: {
    readonly accessibilityLabel?: string;
    readonly disabled?: boolean;
    readonly onPress: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.accessibilityLabel}
    </button>
  ),
}));
vi.mock("../../../components/phone/PressMorph", () => ({
  PressMorph: (props: {
    accessibilityLabel?: string;
    accessibilityState?: { disabled?: boolean; expanded?: boolean };
    disabled?: boolean;
    onPress: () => void;
    children?: ReactNode;
  }) => (
    <button
      type="button"
      disabled={props.disabled}
      aria-label={props.accessibilityLabel}
      aria-disabled={props.disabled === true || props.accessibilityState?.disabled === true}
      aria-expanded={props.accessibilityState?.expanded}
      onClick={props.disabled ? undefined : props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("../../../components/phone/PhoneSheetWindow", () => ({
  PhoneSheetWindow: (props: { open: boolean; onClose: () => void; children: ReactNode }) => {
    mocks.sheetClose = props.onClose;
    return props.open ? <section>{props.children}</section> : null;
  },
}));
vi.mock("../../../components/phone/PhoneText", () => ({ PhoneText: mocks.slot }));
const type = vi.hoisted(() => ({ into: (_: string) => {} }));
vi.mock("../../../components/phone/PhoneTextArea", () => ({
  PhoneTextArea: (props: {
    value: string;
    editable?: boolean;
    onChangeText: (text: string) => void;
  }) => {
    type.into = props.onChangeText;
    return <output data-editable={String(props.editable ?? true)}>{props.value}</output>;
  },
}));
vi.mock("../../../components/phone/SheetAction", () => ({
  SheetAction: (props: { label: string; disabled?: boolean; onPress: () => void }) => {
    mocks.actionPress = props.onPress;
    return mocks.button(props);
  },
  SheetError: mocks.slot,
  SheetTitle: () => null,
}));
vi.mock("../../../components/phone/SheetList", () => ({ SheetScroll: mocks.slot }));
vi.mock("../../../components/phone/phoneTheme", () => ({
  usePhoneColors: () => ({}),
  doneHaptic: () => {},
  errorHaptic: () => {},
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../../components/ui/ErrorBanner", () => ({ ErrorBanner: () => null }));
vi.mock("../../../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../../components/ui/Toast", () => ({ Toast: () => null }));
vi.mock("../../home/phone/EnvironmentPager", () => ({ EnvironmentPager: mocks.slot }));
vi.mock("../../home/phone/EnvironmentStrip", () => ({
  EnvironmentStrip: (props: { onSelect: (id: string) => void }) =>
    mocks.button({ label: "Only Mini", onPress: () => props.onSelect("mini") }),
}));
vi.mock("../../home/phone/PhoneHeader", () => ({
  PhoneHeader: (props: {
    actions: ReactNode;
    search: { query: string; onChange: (query: string) => void; onClose: () => void };
  }) => {
    mocks.search = props.search;
    return props.actions;
  },
}));
vi.mock("../../home/phone/useHeldWhileTouched", () => ({
  useHeldWhileTouched: (value: unknown) => ({ value }),
}));
vi.mock("../TaskboardDetailModal", () => ({
  TaskboardDetailModal: (props: { environmentId: string; taskId: number }) => (
    <article>{`${props.environmentId}#${props.taskId}`}</article>
  ),
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  runAtomCommand: mocks.runAtomCommand,
}));
vi.mock("../useCreateTask", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../useCreateTask")>();
  return {
    useCreateTask: () => {
      const real = actual.useCreateTask();
      return mocks.useRealCreateTask
        ? real
        : {
            submitting: mocks.submitting,
            error: mocks.error,
            create: mocks.create,
            forget: mocks.forget,
            clearError: mocks.clearError,
          };
    },
  };
});
vi.mock("../useTaskThreads", () => ({ useTaskThreads: () => ({ launching: null }) }));
vi.mock("./TaskSections", () => ({
  TaskSections: (props: {
    folds: { parked: boolean; done: boolean };
    foldsLocked?: boolean;
    onFold: (folds: { parked: boolean; done: boolean }) => void;
    onClear: () => void;
  }) => {
    mocks.sections = props;
    return null;
  },
}));
vi.mock("./useMarkDone", () => ({
  useMarkDone: () => ({
    notice: mocks.notice,
    dismissNotice: mocks.dismissNotice,
    isDone: () => false,
    toggle: vi.fn(),
    undo: vi.fn(),
  }),
}));
const place = vi.hoisted(() => vi.fn(() => () => ""));
vi.mock("./useTaskPlace", () => ({ useTaskPlace: place }));
vi.mock("../../../components/phone/PhoneRow", () => ({
  ProgressWave: ({ progressKey }: { progressKey: string }) => <span>{progressKey}</span>,
}));
vi.mock("../../../state/threads", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const threadShellsAtom = Atom.make<ReadonlyArray<ReturnType<typeof presentThreadShell>>>([]);
  return {
    environmentThreadShells: {
      threadShellsAtom,
      threadShellAtom: () => Atom.make((get) => get(threadShellsAtom)[0]),
    },
  };
});
vi.mock("../../../state/environments", () => ({
  useEnvironments: () => ({
    isReady: true,
    environments: mocks.environmentIds.map((id) => ({
      environmentId: id,
      label: id === "mac" ? "Mac" : id === "mini" ? "Mini" : id,
      connection: { phase: mocks.phases[id] ?? "connected" },
    })),
  }),
}));
vi.mock("../../../state/shell", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentShell: { stateValueAtom: () => Atom.make({ status: "live" }) } };
});
vi.mock("../../../state/taskboard", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const boardOf = (repos: ReadonlyArray<string>) =>
    Atom.make(AsyncResult.success({ tasks: [], repos, counts: {} }));
  const boards: Record<string, unknown> = { mac: boardOf(["shop"]), mini: boardOf(["blog"]) };
  const gone = boardOf([]);
  return {
    taskboardEnvironment: {
      snapshot: (id: string) => boards[id] ?? gone,
      create: { label: "taskboard:create" },
    },
    useTaskboardPeerHosts: () => ({ peerHosts: [], peerListsLoading: false }),
  };
});

import { PhoneTaskboard } from "./PhoneTaskboard";
import { ThreadProgress } from "../../home/phone/ThreadProgress";
import { environmentThreadShells } from "../../../state/threads";
import type { TaskboardParams } from "../taskboard-mobile";
import { useBoardVisit } from "../boardVisit";
import { PhoneTaskboardScreen } from "./PhoneTaskboardScreen";

function Board(params: TaskboardParams) {
  return <PhoneTaskboardScreen {...params} {...useBoardVisit()} />;
}

function mountBoard(params: TaskboardParams, options?: { realCreateTask?: boolean }) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.useRealCreateTask = options?.realCreateTask === true;
  mocks.phases = { mac: "connected", mini: "connected" };
  mocks.environmentIds = ["mac", "mini"];
  mocks.notice = null;
  mocks.submitting = false;
  mocks.error = null;
  mocks.sections = null;
  mocks.scrollHandlers = {};
  mocks.create.mockClear();
  mocks.forget.mockClear();
  mocks.clearError.mockClear();
  mocks.dismissNotice.mockClear();
  mocks.scrollTo.mockClear();
  mocks.runAtomCommand.mockReset();
  mocks.actionPress = () => {};
  const page = document.createElement("div");
  const root = createRoot(page);
  const show = () => act(() => root.render(<Board {...params} />));
  show();
  const find = (label: string) =>
    [...page.querySelectorAll("button")].find((button) => button.textContent === label);
  return {
    page,
    show,
    find,
    press: (label: string) => act(async () => find(label)?.click()),
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("keeps a task for the machine it was written for when that one drops", async () => {
  using board = mountBoard({});
  await board.press("Write down a task");
  await board.press("Mac");
  act(() => type.into("Water the plants"));

  mocks.phases = { mac: "disconnected", mini: "connected" };
  board.show();
  await board.press("Write it down");
  expect(mocks.create).not.toHaveBeenCalled();
  expect(board.page.textContent).toContain("Mac can't be reached");
  expect(board.page.querySelector("output")?.textContent).toBe("Water the plants");

  mocks.phases = { mac: "connected", mini: "connected" };
  mocks.environmentIds = ["mac", "mini"];
  board.show();
  await board.press("Write it down");
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(mocks.create.mock.calls[0]![0].label).toBe("Mac");
});

it("keeps the repository of a task while another machine is on the page", async () => {
  using board = mountBoard({});
  await board.press("shop");
  await board.press("Write down a task");
  act(() => type.into("Water the plants"));
  await board.press("Only Mini");
  await board.press("Write it down");
  expect(mocks.create.mock.calls).toEqual([
    [
      expect.objectContaining({ label: "Mac" }),
      "Water the plants",
      "shop",
      expect.objectContaining({ onSettled: expect.any(Function) }),
    ],
  ]);
});

it("does not tag a task with a repository its machine lacks", async () => {
  using board = mountBoard({});
  await board.press("blog");
  await board.press("Write down a task");
  act(() => type.into("Water the plants"));
  await board.press("Only Mini");
  await board.press("Write it down");
  expect(mocks.create.mock.calls).toEqual([
    [
      expect.objectContaining({ label: "Mac" }),
      "Water the plants",
      "",
      expect.objectContaining({ onSettled: expect.any(Function) }),
    ],
  ]);
});

it("never opens the same number on another machine", async () => {
  using here = mountBoard({ environmentId: "mini", taskId: 7 });
  expect(here.page.querySelector("article")?.textContent).toBe("mini#7");

  using away = mountBoard({ environmentId: EnvironmentId.make("gone"), taskId: 7 });
  await away.press("Only Mini");
  expect(away.page.querySelector("article")).toBeNull();
  expect(away.page.textContent).toContain("Task #7 is on a machine that is not connected");
});

it("locks forced folds during search and restores the saved preference when clearing", async () => {
  using _board = mountBoard({});
  expect(mocks.sections?.folds).toEqual({ parked: false, done: false });
  expect(mocks.sections?.foldsLocked).toBe(false);

  act(() => mocks.sections!.onFold({ parked: true, done: false }));
  expect(mocks.sections?.folds).toEqual({ parked: true, done: false });

  act(() => mocks.search.onChange("plants"));
  expect(mocks.sections?.folds).toEqual({ parked: true, done: true });
  expect(mocks.sections?.foldsLocked).toBe(true);

  act(() => mocks.sections!.onFold({ parked: false, done: false }));
  act(() => mocks.search.onClose());
  expect(mocks.sections?.foldsLocked).toBe(false);
  expect(mocks.sections?.folds).toEqual({ parked: true, done: false });

  // Reset shared keepAlive viewAtom preference for subsequent tests.
  act(() => mocks.sections!.onFold({ parked: false, done: false }));
});

it("never lets an earlier create close a reopened sheet or bounce back a closed form", async () => {
  using board = mountBoard({});
  let resolveA = (_outcome: string) => {};
  await board.press("Write down a task");
  act(() => type.into("Task A"));
  mocks.create.mockImplementationOnce((_board, _line, _repo, callbacks) => {
    callbacks?.onStart?.();
    mocks.submitting = true;
    return new Promise((resolve) => (resolveA = resolve));
  });
  await board.press("Write it down");
  board.show();

  // Re-tapping the currently selected machine or editing in the same session must not unlock duplicate submit.
  expect(board.page.querySelector("output")?.getAttribute("data-editable")).toBe("false");
  await board.press("Mac");
  act(() => type.into("Task A edited"));
  expect(mocks.forget).not.toHaveBeenCalled();
  expect(board.page.querySelector("output")?.textContent).toBe("Task A");

  // User closes A and reopens to write B while A is still in flight.
  act(() => mocks.sheetClose());
  expect(board.page.querySelector("section")).toBeNull();
  await board.press("Write down a task");
  expect(board.page.querySelector("output")?.getAttribute("data-editable")).toBe("true");
  // Re-tapping the same machine in the new session without changing draft must not detach A.
  await board.press("Mac");
  expect(mocks.forget).not.toHaveBeenCalled();
  act(() => type.into("Task B"));
  expect(mocks.forget).toHaveBeenCalledTimes(1);
  mocks.submitting = false;
  board.show();

  await act(async () => resolveA("created"));
  expect(board.page.querySelector("section")).not.toBeNull();
  expect(board.page.querySelector("output")?.textContent).toBe("Task B");

  // A failure after closing must never bounce the old sheet back open.
  let resolveFail = (_outcome: string) => {};
  mocks.create.mockImplementationOnce((_board, _line, _repo, callbacks) => {
    callbacks?.onStart?.();
    return new Promise((resolve) => (resolveFail = resolve));
  });
  await board.press("Write it down");
  act(() => mocks.sheetClose());
  expect(board.page.querySelector("section")).toBeNull();
  await act(async () => resolveFail("interrupted"));
  expect(board.page.querySelector("section")).toBeNull();
  expect(board.page.querySelector("output")).toBeNull();
});

it("clears an untouched draft when a closed or reopened create finishes successfully", async () => {
  using board = mountBoard({});
  let resolveA = (_outcome: string) => {};
  mocks.create.mockImplementationOnce((_board, _line, _repo, callbacks) => {
    callbacks?.onStart?.();
    return new Promise((resolve) => (resolveA = resolve));
  });
  await board.press("Write down a task");
  act(() => type.into("Task Once"));
  await board.press("Write it down");
  act(() => mocks.sheetClose());
  expect(board.page.querySelector("section")).toBeNull();

  // Reopen without editing: success clears A while leaving the reopened sheet open.
  await board.press("Write down a task");
  expect(board.page.querySelector("output")?.textContent).toBe("Task Once");
  await act(async () => resolveA("created"));
  expect(board.page.querySelector("section")).not.toBeNull();
  expect(board.page.querySelector("output")?.textContent).toBe("");
});

it("keeps draft submission locked across tab unmount and clears it when onSettled fires", async () => {
  let settleA: undefined | ((outcome: "created" | "failed" | "interrupted") => void);
  mocks.create.mockImplementationOnce((_board, _line, _repo, callbacks) => {
    callbacks?.onStart?.();
    settleA = callbacks?.onSettled;
    return new Promise(() => {});
  });
  {
    using board = mountBoard({});
    await board.press("Write down a task");
    act(() => type.into("Task Away"));
    await board.press("Write it down");
    act(() => mocks.sheetClose());
    void board;
  }
  {
    using returned = mountBoard({});
    await returned.press("Write down a task");
    expect(returned.find("Writing it down…")?.disabled).toBe(true);
    await act(async () => settleA?.("created"));
    expect(returned.page.querySelector("output")?.textContent).toBe("");
    void returned;
  }
});

it("dismisses a cross-environment undo notice when switching machines", async () => {
  using board = mountBoard({});
  mocks.notice = {
    message: "Done",
    closed: {
      row: { key: "mac:7", board: { environmentId: "mac" } },
      at: "2026-01-01T00:00:00.000Z",
    },
  };
  board.show();
  await board.press("Only Mini");
  expect(mocks.dismissNotice).toHaveBeenCalledTimes(1);
});

it("restores scroll offset immediately without waiting for new layout events and resets uncached views", async () => {
  {
    using board = mountBoard({ environmentId: "mac" });
    act(() => mocks.scrollHandlers.onLayout?.({ nativeEvent: { layout: { height: 600 } } }));
    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 1200));
    act(() => mocks.scrollHandlers.onScrollBeginDrag?.());
    act(() => mocks.scrollHandlers.onScroll?.({ nativeEvent: { contentOffset: { y: 320 } } }));

    // Switching to an uncached environment resets to top instead of inheriting 320.
    await board.press("Only Mini");
    expect(mocks.scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
    void board;
  }
  {
    using returned = mountBoard({ environmentId: "mac" });
    act(() => mocks.scrollHandlers.onLayout?.({ nativeEvent: { layout: { height: 600 } } }));
    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 1200));
    expect(mocks.scrollTo).toHaveBeenCalledWith({ y: 320, animated: false });

    // Search matches everything (dimensions unchanged), then clearing immediately restores 320.
    mocks.scrollTo.mockClear();
    act(() => mocks.search.onChange("all"));
    act(() => mocks.search.onClose());
    expect(mocks.scrollTo).toHaveBeenCalledWith({ y: 320, animated: false });
    void returned;
  }
  {
    // Original offset 900 with shorter search height 800/viewport 600 must wait for full relayout instead of clamping to 200.
    using deep = mountBoard({ environmentId: "mac" });
    act(() => mocks.scrollHandlers.onLayout?.({ nativeEvent: { layout: { height: 600 } } }));
    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 1800));
    act(() => mocks.scrollHandlers.onScrollBeginDrag?.());
    act(() => mocks.scrollHandlers.onScroll?.({ nativeEvent: { contentOffset: { y: 900 } } }));

    mocks.scrollTo.mockClear();
    act(() => mocks.search.onChange("short"));
    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 800));
    act(() => mocks.search.onClose());
    expect(mocks.scrollTo).not.toHaveBeenCalled();

    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 1800));
    expect(mocks.scrollTo).toHaveBeenCalledWith({ y: 900, animated: false });

    // Original offset 0: scrolling during search then clearing explicitly resets back to 0.
    act(() => mocks.scrollHandlers.onScrollBeginDrag?.());
    act(() => mocks.scrollHandlers.onScroll?.({ nativeEvent: { contentOffset: { y: 0 } } }));
    mocks.scrollTo.mockClear();
    act(() => mocks.search.onChange("narrow"));
    act(() => mocks.scrollHandlers.onScrollBeginDrag?.());
    act(() => mocks.scrollHandlers.onScroll?.({ nativeEvent: { contentOffset: { y: 500 } } }));
    act(() => mocks.search.onClose());
    expect(mocks.scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    void deep;
  }
});

it("does not record search scroll offsets or keep unbounded non-search entries", async () => {
  {
    using board = mountBoard({});
    act(() => mocks.scrollHandlers.onScrollBeginDrag?.());
    act(() => mocks.scrollHandlers.onScroll?.({ nativeEvent: { contentOffset: { y: 280 } } }));
    // Scrolling while searching must not overwrite the non-search offset or remember the query.
    act(() => mocks.search.onChange("secret-query-1"));
    act(() => mocks.scrollHandlers.onScrollBeginDrag?.());
    act(() => mocks.scrollHandlers.onScroll?.({ nativeEvent: { contentOffset: { y: 760 } } }));
    act(() => mocks.search.onChange("secret-query-2"));
    act(() => mocks.scrollHandlers.onScrollBeginDrag?.());
    act(() => mocks.scrollHandlers.onScroll?.({ nativeEvent: { contentOffset: { y: 900 } } }));
    // Re-entering a previous query must not trigger a scroll restore.
    act(() => mocks.search.onChange("secret-query-1"));
    act(() => mocks.scrollHandlers.onLayout?.({ nativeEvent: { layout: { height: 600 } } }));
    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 1400));
    expect(mocks.scrollTo).not.toHaveBeenCalled();
    // Clearing search restores the saved non-search offset (280), not the search offset (760).
    act(() => mocks.search.onClose());
    act(() => mocks.scrollHandlers.onLayout?.({ nativeEvent: { layout: { height: 600 } } }));
    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 1400));
    expect(mocks.scrollTo).toHaveBeenCalledWith({ y: 280, animated: false });
    void board;
  }

  // Saving more than 24 distinct non-search views evicts the oldest entry.
  const manyEnvs = Array.from({ length: 25 }, (_, index) => `env-${index}`);
  for (const id of manyEnvs) {
    using envBoard = mountBoard({ environmentId: id });
    mocks.environmentIds = manyEnvs;
    envBoard.show();
    act(() => mocks.scrollHandlers.onScrollBeginDrag?.());
    act(() => mocks.scrollHandlers.onScroll?.({ nativeEvent: { contentOffset: { y: 200 } } }));
    void envBoard;
  }
  {
    using oldest = mountBoard({});
    mocks.environmentIds = manyEnvs;
    oldest.show();
    mocks.scrollTo.mockClear();
    act(() => mocks.scrollHandlers.onLayout?.({ nativeEvent: { layout: { height: 600 } } }));
    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 1400));
    expect(mocks.scrollTo).not.toHaveBeenCalled();
    void oldest;
  }
  {
    using newest = mountBoard({ environmentId: "env-24" });
    mocks.environmentIds = manyEnvs;
    newest.show();
    act(() => mocks.scrollHandlers.onLayout?.({ nativeEvent: { layout: { height: 600 } } }));
    act(() => mocks.scrollHandlers.onContentSizeChange?.(360, 1400));
    expect(mocks.scrollTo).toHaveBeenCalledWith({ y: 200, animated: false });
    void newest;
  }
});

it("never deadlocks on rapid double-tap with the real create lock", async () => {
  const defer = () => {
    let resolve!: (value: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };

  // A: Two identical callbacks in the same render batch (adb double-tap) must only submit once and unlock on success.
  {
    using board = mountBoard({}, { realCreateTask: true });
    const first = defer();
    mocks.runAtomCommand.mockReturnValueOnce(first.promise);

    await board.press("Write down a task");
    act(() => type.into("Verify99"));
    const tap = mocks.actionPress;
    await act(async () => {
      tap();
      tap();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(1);
    expect(board.find("Writing it down…")?.disabled).toBe(true);

    await act(async () => first.resolve(AsyncResult.success(undefined)));
    expect(board.page.querySelector("section")).toBeNull();

    // Reopen and create a second task to prove no stale submission lock remains.
    await board.press("Write down a task");
    expect(board.page.querySelector("output")?.textContent).toBe("");
    expect(board.find("Write it down")).toBeDefined();

    const second = defer();
    mocks.runAtomCommand.mockReturnValueOnce(second.promise);
    act(() => type.into("Verify100"));
    await board.press("Write it down");
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(2);
    await act(async () => second.resolve(AsyncResult.success(undefined)));
    expect(board.page.querySelector("section")).toBeNull();
    void board;
  }

  // B: Same-frame submit + edit in the same session must neither detach the request nor mutate the locked draft.
  {
    using board = mountBoard({}, { realCreateTask: true });
    const req = defer();
    mocks.runAtomCommand.mockReturnValueOnce(req.promise);

    await board.press("Write down a task");
    act(() => type.into("Locked draft"));
    const tap = mocks.actionPress;
    const change = type.into;
    await act(async () => {
      tap();
      change("Tampered draft");
    });
    expect(board.page.querySelector("output")?.textContent).toBe("Locked draft");
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(1);

    await act(async () => req.resolve(AsyncResult.success(undefined)));
    expect(board.page.querySelector("section")).toBeNull();
    void board;
  }

  // C: Double-tap failure and interruption both unlock cleanly for single-tap retry with the draft intact.
  {
    using board = mountBoard({}, { realCreateTask: true });
    const failReq = defer();
    mocks.runAtomCommand.mockReturnValueOnce(failReq.promise);

    await board.press("Write down a task");
    act(() => type.into("Retry task"));
    const tap = mocks.actionPress;
    await act(async () => {
      tap();
      tap();
    });
    await act(async () => failReq.resolve(AsyncResult.failure(Cause.fail(new Error("boom")))));
    expect(board.page.querySelector("section")).not.toBeNull();
    expect(board.page.querySelector("output")?.textContent).toBe("Retry task");
    expect(board.page.textContent).toContain("boom");
    expect(board.find("Write it down")?.disabled).toBe(false);

    const droppedReq = defer();
    mocks.runAtomCommand.mockReturnValueOnce(droppedReq.promise);
    await board.press("Write it down");
    await act(async () => droppedReq.resolve(AsyncResult.failure(Cause.interrupt(0))));
    expect(board.page.querySelector("section")).not.toBeNull();
    expect(board.page.querySelector("output")?.textContent).toBe("Retry task");
    expect(board.page.textContent).toContain("connection dropped");
    expect(board.find("Write it down")?.disabled).toBe(false);

    const okReq = defer();
    mocks.runAtomCommand.mockReturnValueOnce(okReq.promise);
    await board.press("Write it down");
    await act(async () => okReq.resolve(AsyncResult.success(undefined)));
    expect(board.page.querySelector("section")).toBeNull();
    void board;
  }

  // D: Double-tapping a tag-only line that fails validation must not leave the sheet locked.
  {
    using board = mountBoard({}, { realCreateTask: true });
    await board.press("Write down a task");
    act(() => type.into("#shop"));
    const tap = mocks.actionPress;
    await act(async () => {
      tap();
      tap();
    });
    expect(mocks.runAtomCommand).not.toHaveBeenCalled();
    expect(board.find("Write it down")?.disabled).toBe(false);
    expect(board.page.textContent).toContain("cannot be empty");

    const okReq = defer();
    mocks.runAtomCommand.mockReturnValueOnce(okReq.promise);
    act(() => type.into("#shop Buy milk"));
    await board.press("Write it down");
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(1);
    await act(async () => okReq.resolve(AsyncResult.success(undefined)));
    expect(board.page.querySelector("section")).toBeNull();
    void board;
  }

  // E: Double-tap + close + unmount/remount keeps the draft locked until settlement, then clears on success or unlocks on failure.
  {
    const okReq = defer();
    {
      using board = mountBoard({}, { realCreateTask: true });
      mocks.runAtomCommand.mockReturnValueOnce(okReq.promise);
      await board.press("Write down a task");
      act(() => type.into("Cross tab ok"));
      const tap = mocks.actionPress;
      await act(async () => {
        tap();
        tap();
      });
      act(() => mocks.sheetClose());
      void board;
    }
    {
      using returned = mountBoard({}, { realCreateTask: true });
      await returned.press("Write down a task");
      expect(returned.find("Writing it down…")?.disabled).toBe(true);
      const staleTap = mocks.actionPress;
      await act(async () => {
        staleTap();
        staleTap();
      });
      expect(mocks.runAtomCommand).not.toHaveBeenCalled();
      await act(async () => okReq.resolve(AsyncResult.success(undefined)));
      expect(returned.page.querySelector("section")).not.toBeNull();
      expect(returned.page.querySelector("output")?.textContent).toBe("");
      void returned;
    }
  }
  {
    const failReq = defer();
    {
      using board = mountBoard({}, { realCreateTask: true });
      mocks.runAtomCommand.mockReturnValueOnce(failReq.promise);
      await board.press("Write down a task");
      act(() => type.into("Cross tab fail"));
      const tap = mocks.actionPress;
      await act(async () => {
        tap();
        tap();
      });
      act(() => mocks.sheetClose());
      void board;
    }
    {
      using returned = mountBoard({}, { realCreateTask: true });
      await returned.press("Write down a task");
      expect(returned.find("Writing it down…")?.disabled).toBe(true);
      await act(async () => failReq.resolve(AsyncResult.failure(Cause.fail(new Error("offline")))));
      expect(returned.page.querySelector("output")?.textContent).toBe("Cross tab fail");
      expect(returned.find("Write it down")?.disabled).toBe(false);
      const retryReq = defer();
      mocks.runAtomCommand.mockReturnValueOnce(retryReq.promise);
      await returned.press("Write it down");
      expect(mocks.runAtomCommand).toHaveBeenCalledTimes(1);
      await act(async () => retryReq.resolve(AsyncResult.success(undefined)));
      expect(returned.page.querySelector("section")).toBeNull();
      void returned;
    }
  }

  // F: Closing, reopening, and editing detaches the previous request so double-tapping the new draft cannot collide with it.
  {
    using board = mountBoard({}, { realCreateTask: true });
    const reqA = defer();
    const reqB = defer();
    mocks.runAtomCommand.mockReturnValueOnce(reqA.promise).mockReturnValueOnce(reqB.promise);

    await board.press("Write down a task");
    act(() => type.into("Task A"));
    await board.press("Write it down");
    act(() => mocks.sheetClose());
    await board.press("Write down a task");
    act(() => type.into("Task B"));

    const tapB = mocks.actionPress;
    await act(async () => {
      tapB();
      tapB();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(2);

    await act(async () => reqA.resolve(AsyncResult.success(undefined)));
    expect(board.page.querySelector("section")).not.toBeNull();
    expect(board.page.querySelector("output")?.textContent).toBe("Task B");
    expect(board.find("Writing it down…")?.disabled).toBe(true);

    await act(async () => reqB.resolve(AsyncResult.success(undefined)));
    expect(board.page.querySelector("section")).toBeNull();
    void board;
  }
});

it("holds the embedded board while covered and follows streaming counts only in the progress row", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const registry = AtomRegistry.make();
  const mac = EnvironmentId.make("mac");
  const raw = makeRawThreadShell({
    status: "running",
    activeRunId: RunId.make("run"),
    latestRunId: RunId.make("run"),
    itemCount: 1,
  });
  const thread = presentThreadShell(mac, raw);
  const shells = environmentThreadShells.threadShellsAtom as Atom.Writable<
    ReadonlyArray<typeof thread>
  >;
  registry.set(shells, [thread]);
  const page = document.createElement("div");
  const root = createRoot(page);
  function Embedded({ visible }: { visible: boolean }) {
    return (
      <>
        <PhoneTaskboard
          {...useBoardVisit()}
          visible={visible}
          environmentId={mac}
          environments={[{ environmentId: mac, label: "Mac", offline: false }]}
          attentionEnvironmentIds={new Set()}
          onEnvironmentChange={vi.fn()}
          onOpenEnvironments={vi.fn()}
        />
        <ThreadProgress thread={thread} visible={visible} />
      </>
    );
  }
  const render = (visible: boolean) =>
    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <Embedded visible={visible} />
        </RegistryContext>,
      ),
    );
  render(true);
  place.mockClear();
  act(() => registry.set(shells, [presentThreadShell(mac, { ...raw, itemCount: 2 })]));
  expect(place).not.toHaveBeenCalled();
  expect(page.querySelector("span")?.textContent).toBe("2");
  render(false);
  place.mockClear();
  act(() =>
    registry.set(shells, [presentThreadShell(mac, { ...raw, itemCount: 3, title: "Changed" })]),
  );
  expect(place).not.toHaveBeenCalled();
  expect(page.querySelector("span")?.textContent).toBe("2");
  render(true);
  expect(place).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    new Map([[thread.id, expect.objectContaining({ title: "Changed" })]]),
  );
  expect(page.querySelector("span")?.textContent).toBe("3");
  act(() => root.unmount());
  registry.dispose();
  vi.unstubAllGlobals();
});
