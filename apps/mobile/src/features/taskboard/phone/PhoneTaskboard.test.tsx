// oxlint-disable t3code/no-mock-soup-in-tests -- Node cannot load the native parts; which machine a task belongs to is decided for real.
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  create: vi.fn(async (_board: { label: string }, _line: string, _repo: string) => "created"),
  phases: { mac: "connected", mini: "connected" } as Record<string, string>,
  slot: ({ children }: { children?: ReactNode }) => children,
  button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => {}, isVisible: () => false },
  ScrollView: mocks.slot,
  View: mocks.slot,
}));
vi.mock("react-native-reanimated", () => ({ LayoutAnimationConfig: mocks.slot }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ canGoBack: () => false }) }));
vi.mock("../../settings/settings-navigation", () => ({ openSettings: () => {} }));
vi.mock("../../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../../components/phone/OfflineBar", () => ({
  OfflineBar: () => null,
  OfflinePage: () => null,
  TroubleBar: ({ text }: { text: string }) => <p>{text}</p>,
}));
vi.mock("../../../components/phone/PhoneChip", () => ({ PhoneChip: mocks.button }));
vi.mock("../../../components/phone/PressMorph", () => ({
  PressMorph: (props: {
    accessibilityLabel?: string;
    onPress: () => void;
    children?: ReactNode;
  }) => (
    <button type="button" aria-label={props.accessibilityLabel} onClick={props.onPress}>
      {props.children}
    </button>
  ),
}));
vi.mock("../../../components/phone/PhoneSheetWindow", () => ({
  PhoneSheetWindow: (props: { open: boolean; children: ReactNode }) =>
    props.open ? <section>{props.children}</section> : null,
}));
vi.mock("../../../components/phone/PhoneText", () => ({ PhoneText: mocks.slot }));
const type = vi.hoisted(() => ({ into: (_: string) => {} }));
vi.mock("../../../components/phone/PhoneTextArea", () => ({
  PhoneTextArea: (props: { value: string; onChangeText: (text: string) => void }) => {
    type.into = props.onChangeText;
    return <output>{props.value}</output>;
  },
}));
vi.mock("../../../components/phone/SheetAction", () => ({
  SheetAction: mocks.button,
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
  PhoneHeader: (props: { actions: ReactNode }) => props.actions,
}));
vi.mock("../../home/phone/useHeldWhileTouched", () => ({
  useHeldWhileTouched: (value: unknown) => ({ value }),
}));
vi.mock("../TaskboardDetailModal", () => ({
  TaskboardDetailModal: (props: { environmentId: string; taskId: number }) => (
    <article>{`${props.environmentId}#${props.taskId}`}</article>
  ),
}));
vi.mock("../useCreateTask", () => ({
  useCreateTask: () => ({ submitting: false, error: null, create: mocks.create, clearError() {} }),
}));
vi.mock("../useTaskThreads", () => ({ useTaskThreads: () => ({ launching: null }) }));
vi.mock("./TaskSections", () => ({ TaskSections: () => null }));
vi.mock("./useMarkDone", () => ({ useMarkDone: () => ({ notice: null }) }));
vi.mock("./useTaskPlace", () => ({ useTaskPlace: () => () => "" }));
vi.mock("../../../state/entities", () => ({ useThreadShells: () => [] }));
vi.mock("../../../state/environments", () => ({
  useEnvironments: () => ({
    isReady: true,
    environments: ["mac", "mini"].map((id) => ({
      environmentId: id,
      label: id === "mac" ? "Mac" : "Mini",
      connection: { phase: mocks.phases[id] },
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
    taskboardEnvironment: { snapshot: (id: string) => boards[id] ?? gone },
    useTaskboardPeerHosts: () => ({ peerHosts: [], peerListsLoading: false }),
  };
});

import type { TaskboardParams } from "../taskboard-mobile";
import { useBoardVisit } from "../boardVisit";
import { PhoneTaskboardScreen } from "./PhoneTaskboardScreen";

function Board(params: TaskboardParams) {
  return <PhoneTaskboardScreen {...params} {...useBoardVisit()} />;
}

function mountBoard(params: TaskboardParams) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.phases = { mac: "connected", mini: "connected" };
  mocks.create.mockClear();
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
    [expect.objectContaining({ label: "Mac" }), "Water the plants", "shop"],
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
    [expect.objectContaining({ label: "Mac" }), "Water the plants", ""],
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
