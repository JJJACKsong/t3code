// oxlint-disable t3code/no-mock-soup-in-tests -- The native list and route shell are unavailable under jsdom.
import { RegistryContext } from "@effect/atom-react";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { quietThreadShellList } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, useContext, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { makeRawThreadShell } from "../../../test-fixtures";
import { ThreadPrDemandContext } from "../../../state/thread-pr-demand";

const env = EnvironmentId.make("mac");
const raw = makeRawThreadShell({
  status: "running",
  activeRunId: RunId.make("run"),
  latestRunId: RunId.make("run"),
  itemCount: 1,
});
const shells = Atom.make([presentThreadShell(env, raw)]);
const rows = quietThreadShellList(shells);
const data = vi.fn();
const build = vi.fn();
const slot = ({ children }: { children: ReactNode }) => children;
vi.mock("react-native", () => ({ View: "div" }));
vi.mock("react-native-reanimated", () => ({ default: { View: "div" } }));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children: ReactNode }) => slot({ children }),
}));
vi.mock("@react-navigation/native", () => ({}));
vi.mock("../../../lib/appState", () => ({ useAppActive: () => true }));
vi.mock("../../../native/NativeScrollViewMarker", () => ({ NativeScrollView: "div" }));
vi.mock("../../../state/olderSettledShelf", () => ({}));
vi.mock("../../../state/workspaces", async () => ({
  workspacesAtom: (await import("effect/reactivity/Atom")).make({}),
}));
vi.mock("../../../state/threads", () => ({
  environmentThreadShells: {
    get navigationThreadShellsAtom() {
      return rows;
    },
  },
  unconfirmedEnvironmentAtom: () => Atom.make(false),
}));
vi.mock("../../../state/rooms", async () => ({
  openableRoomsAtom: (await import("effect/reactivity/Atom")).make(new Map()),
}));
vi.mock("../../../state/shell", () => ({
  environmentShell: { statusAtom: () => Atom.make("live") },
}));
vi.mock("../../../state/workspace", () => ({
  workspaceConnections: {
    get environmentsAtom() {
      return Atom.make([
        {
          environmentId: env,
          isEnabled: true,
          connectionState: "connected",
          connectionError: null,
        },
      ]);
    },
  },
}));
vi.mock("../../../state/use-pending-new-tasks", () => ({
  useLaunchingThreads: (threads: unknown) => threads,
}));
vi.mock("../../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabControls: () => null,
}));
vi.mock("../../threads/thread-list-scroll-anchor", () => ({
  useThreadListScrollAnchor: () => ({}),
}));
vi.mock("../../threads/thread-list-items", () => ({}));
vi.mock("../../threads/threadListAnimations", () => ({ THREAD_LIST_ROW_LAYOUT: null }));
vi.mock("../HomeListEmpty", () => ({ HomeListEmpty: () => null }));
vi.mock("../thread-swipe-actions", () => ({
  SwipeableScrollGateProvider: (props: { children: ReactNode }) => slot(props),
}));
vi.mock("../ThreadUndoNotice", () => ({ ThreadUndoNotice: () => null }));
vi.mock("../useHomeThreadData", () => ({
  useHomeThreadData: (props: unknown) => {
    data(props);
    return { heldEnvironmentIds: [], seatSearch: {}, roomCards: [], workspaceFolders: [] };
  },
}));
vi.mock("../useHomeThreadRows", () => ({
  useHomeThreadRows: () => ({ listRef: { current: null } }),
}));
vi.mock("./chatRows", () => ({ useChatRowFace: () => null }));
vi.mock("../../../components/phone/motion", () => ({ usePhoneMotion: () => ({}) }));
vi.mock("../../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("./phoneChatItems", () => ({
  buildPhoneChatItems: () => {
    build();
    return {
      items: [{}],
      order: { rooms: [], workspaces: [], conversations: [] },
      pinnedAmong: [],
    };
  },
}));
vi.mock("./useHeldWhileTouched", () => ({ useHeldWhileTouched: (value: unknown) => ({ value }) }));
vi.mock("./useWorkspaceActions", () => ({ useWorkspaceActions: () => ({}) }));
vi.mock("@legendapp/list/reanimated", () => ({
  AnimatedLegendList: () => <span>{String(useContext(ThreadPrDemandContext))}</span>,
}));

import { ChatsPage } from "./ChatsPage";
import { useHomeOverview } from "./useHomeOverview";

it("skips folder work and the initial reorder in Chats, and withdraws PR demand when covered", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (visible: boolean) => {
    const props = {
      view: "conversations",
      arrival: null,
      list: { selectedEnvironmentId: null, searchQuery: "", visible, environments: [] },
    } as unknown as ComponentProps<typeof ChatsPage>;
    act(() => root.render(<ChatsPage {...props} />));
  };
  render(true);
  expect(build).toHaveBeenCalledTimes(1);
  expect(data).toHaveBeenCalledWith(
    expect.objectContaining({ isGroupFirst: true, needsWorkspaceFolders: false }),
  );
  expect(container.textContent).toBe("true");
  render(false);
  expect(container.textContent).toBe("false");
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("keeps the machine dots quiet through streaming ticks while still following new requests", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const registry = AtomRegistry.make();
  const root = createRoot(document.createElement("div"));
  const renders = vi.fn();
  function Probe({ shown }: { shown: boolean }) {
    const { overview } = useHomeOverview(true, null, shown);
    renders(overview);
    return null;
  }
  for (const shown of [false, true]) {
    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <Probe shown={shown} />
        </RegistryContext>,
      ),
    );
    renders.mockClear();
    act(() =>
      registry.set(shells, [presentThreadShell(env, { ...raw, itemCount: shown ? 3 : 2 })]),
    );
    expect(renders).not.toHaveBeenCalled();
  }
  act(() =>
    root.render(
      <RegistryContext value={registry}>
        <Probe shown={false} />
      </RegistryContext>,
    ),
  );
  act(() =>
    registry.set(shells, [
      {
        ...presentThreadShell(env, { ...raw, status: "idle", activeRunId: null }),
        hasPendingApprovals: true,
      },
    ]),
  );
  expect(renders.mock.lastCall![0].attentionEnvironmentIds.has(env)).toBe(true);
  act(() => root.unmount());
  registry.dispose();
  vi.unstubAllGlobals();
});
