// oxlint-disable t3code/no-mock-soup-in-tests -- RoomChatScreen composes native navigation, keyboard, and query layers that require doubles in jsdom.
import { EnvironmentId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { RoomChatScreen } from "./RoomChatScreen";

const state = vi.hoisted(() => ({
  phone: true,
  detail: null as ProjectRoomSnapshot | null,
  appBar: null as null | {
    readonly actions?: ReadonlyArray<{
      readonly accessibilityLabel: string;
      readonly icon: string;
      readonly onPress: () => void;
    }>;
    readonly optionsVersion?: ReadonlyArray<unknown>;
  },
  dismissKeyboard: vi.fn(),
  dispatch: vi.fn(),
  getState: vi.fn(),
  goBack: vi.fn(),
  push: vi.fn((name: string, params: object) => ({ type: "PUSH", payload: { name, params } })),
}));

const host = EnvironmentId.make("env-1");
const roomId = RoomId.make("room-1");
const leadThreadId = ThreadId.make("thread-lead");
const now = IsoDateTime.make("2026-12-28T10:00:00.000Z");
const leadSeat: ProjectRoomSeatView = {
  seatId: RoomSeatId.make("seat-lead"),
  roomId,
  handle: RoomHandle.make("lead"),
  name: "Lead",
  responsibility: "",
  role: "lead",
  targetProjectId: ProjectId.make("project-1"),
  environmentId: host,
  threadId: leadThreadId,
  workspaceMode: "worktree",
  letCook: true,
  lastSeenSeq: 0,
  directoryVersionSeen: 1,
  createdAt: now,
  threadTitle: "Lead",
  projectTitle: "T3 Code",
  modelSelection: null,
  state: "idle",
  activeRunSummary: null,
  unreadCount: 0,
  worktreePath: null,
  branch: "main",
  latestTurnSummary: null,
  pendingRequestCount: 0,
};

function makeDetail(seats: ReadonlyArray<ProjectRoomSeatView>): ProjectRoomSnapshot {
  return {
    room: {
      id: roomId,
      projectId: ProjectId.make("project-1"),
      title: "Team room",
      leadSeatId: leadSeat.seatId,
      leadThreadId,
      directoryVersion: 1,
      ownerLastReadSeq: 0,
      whiteboard: "",
      rules: "",
      wakePolicy: "bench_only",
      hopBudgetPerHumanTurn: 2,
      hopsUsedSinceHuman: 0,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    },
    seats,
    entries: [],
    pendingRequests: [],
    latestSeq: 0,
    ownerUnreadCount: 0,
    leadUnreadCount: 0,
  };
}

const slot = vi.hoisted(
  () =>
    ({ children }: { readonly children?: ReactNode }) =>
      children ?? null,
);
const emptyMap = vi.hoisted(() => new Map());

vi.mock("react-native", () => ({
  Keyboard: { dismiss: state.dismissKeyboard },
  Pressable: slot,
  View: slot,
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: slot,
  KeyboardStickyView: slot,
}));
vi.mock("react-native-reanimated", () => ({
  useSharedValue: (initial: number) => ({ value: initial, set: () => {} }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => {
    if (atom === "phase") return "connected";
    if (atom === "unconfirmed") return false;
    if (atom === "canSend") return true;
    return undefined;
  },
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: state.push },
  useIsFocused: () => true,
  useNavigation: () => ({
    dispatch: state.dispatch,
    getState: state.getState,
    goBack: state.goBack,
  }),
}));
vi.mock("./PendingRoomRequestItem", () => ({
  mountedApprovalDetail: () => undefined,
  useRoomApprovals: () => ({ states: new Map() }),
}));
vi.mock("../../lib/useDelayedStatus", () => ({ useDelayedStatus: () => null }));
vi.mock("../threads/phone/ThreadHints", () => ({ ThreadHints: () => null }));
vi.mock("../threads/phone/UnderBar", () => ({ UnderBarHost: slot }));
vi.mock("./RoomFeed", () => ({ RoomFeed: () => null }));
vi.mock("./RoomChatComposer", () => ({ RoomChatComposer: () => null }));
vi.mock("./RoomInboxSheet", () => ({ RoomInboxSheet: () => null }));
vi.mock("../threads/threadMessageJump", () => ({ requestThreadRunJump: () => {} }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: {
    readonly actions?: ReadonlyArray<{
      readonly accessibilityLabel: string;
      readonly icon: string;
      readonly onPress: () => void;
    }>;
    readonly optionsVersion?: ReadonlyArray<unknown>;
  }) => {
    state.appBar = props;
    return null;
  },
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: slot }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ComposerSurface", () => ({
  COMPOSER_BOTTOM_GUTTER: 6,
  useComposerBottomInset: () => 24,
}));
vi.mock("../../components/ui/useBarInset", () => ({ useBarOverlap: () => 0 }));
vi.mock("../../lib/appState", () => ({ useAppActive: () => true }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { connectionPhaseAtom: () => "phase" },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: { detail: state.detail, archivedRoom: null },
    error: null,
    isSuccess: true,
    refresh: () => {},
  }),
}));
vi.mock("../../state/rooms", () => ({
  roomsEnvironment: {
    subscribe: () => null,
    sendSeat: { permissionAtom: () => "canSend" },
  },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { threadShellAtom: () => "thread" },
  unconfirmedEnvironmentAtom: () => "unconfirmed",
}));
vi.mock("../threads/use-visible-second-clock", () => ({ useVisibleSecondClock: () => 0 }));
vi.mock("../../components/phone/BoxFooting", () => ({ BoxFooting: () => null }));
vi.mock("../../components/phone/OfflineBar", () => ({
  OfflineBar: () => null,
  OfflinePage: () => null,
}));
vi.mock("../../components/phone/PhoneBar", () => ({ PhoneBarTitle: () => null }));
vi.mock("../../components/phone/PhoneRow", () => ({ ProgressWave: () => null }));
vi.mock("../../components/phone/PhoneText", () => ({ PhoneText: slot }));
vi.mock("../../components/phone/phoneTheme", () => ({
  usePhoneColors: () => ({ surface: "#000", textMuted: "#888" }),
}));
vi.mock("../../components/phone/RoomMark", () => ({ RoomMark: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../home/phone/homeRequests", () => ({
  homeAnswers: {},
  homeSends: { subscribe: () => () => {}, snapshot: () => emptyMap },
  showHomeReply: () => {},
}));
vi.mock("../home/phone/homeReplySettlement", () => ({ watchHomeReplies: () => () => {} }));
vi.mock("../home/phone/ReplySheet", () => ({ ReplySheet: () => null }));
vi.mock("../layout/useAndroidPhone", () => ({ useAndroidPhone: () => state.phone }));
vi.mock("./phone/RoomMoreSheet", () => ({ RoomMoreSheet: () => null }));
vi.mock("./phone/RoomNote", () => ({ RoomNote: () => null }));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.phone = true;
  state.detail = makeDetail([leadSeat]);
  state.appBar = null;
  state.dismissKeyboard.mockClear();
  state.dispatch.mockClear();
  state.getState.mockReset();
  state.goBack.mockClear();
  state.push.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("puts a one-tap lead chat action beside overflow on Android phones and opens the lead thread", () => {
  state.detail = makeDetail([{ ...leadSeat, state: "working", activeSubagentCount: 2 }]);
  act(() => {
    root.render(
      <RoomChatScreen
        route={{
          params: { environmentId: host, roomId },
        }}
      />,
    );
  });

  expect(container.textContent).toContain("Lead · Running · 2 subagents");
  expect(state.appBar?.actions).toHaveLength(2);
  expect(state.appBar?.actions?.[0]).toMatchObject({
    accessibilityLabel: "The lead's own chat",
    icon: "bubble.left",
  });
  expect(state.appBar?.actions?.[1]).toMatchObject({
    accessibilityLabel: "This group",
    icon: "ellipsis",
  });
  expect(state.appBar?.optionsVersion).toContain(leadThreadId);

  act(() => {
    state.appBar?.actions?.[0]?.onPress();
  });

  expect(state.dismissKeyboard).toHaveBeenCalledTimes(1);
  expect(state.push).toHaveBeenCalledExactlyOnceWith("Thread", {
    environmentId: host,
    threadId: leadThreadId,
  });
  expect(state.dispatch).toHaveBeenCalledTimes(1);

  state.getState.mockReturnValue({
    index: 1,
    routes: [
      { name: "Thread", params: { environmentId: host, threadId: leadThreadId } },
      { name: "RoomChat", params: { environmentId: host, roomId } },
    ],
  });
  act(() => state.appBar?.actions?.[0]?.onPress());
  expect(state.goBack).toHaveBeenCalledOnce();
  expect(state.dispatch).toHaveBeenCalledTimes(1);
});

it("shows only the group overflow action when the lead seat is absent", () => {
  state.detail = makeDetail([]);

  act(() => {
    root.render(
      <RoomChatScreen
        route={{
          params: { environmentId: host, roomId },
        }}
      />,
    );
  });

  expect(state.appBar?.actions).toHaveLength(1);
  expect(state.appBar?.actions?.[0]).toMatchObject({
    accessibilityLabel: "This group",
    icon: "ellipsis",
  });
});
