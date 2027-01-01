// oxlint-disable t3code/no-mock-soup-in-tests -- Tests phone room feed top/bottom inset clearance with minimal native doubles in jsdom.
import { EnvironmentId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomHandle, RoomId, RoomSeatId, type ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { PHONE_ROOM_FEED_CONTENT_STYLE, PHONE_ROOM_FEED_END_GAP, RoomFeed } from "./RoomFeed";

const state = vi.hoisted(() => ({
  phone: true,
  chatListProps: null as null | {
    readonly contentContainerStyle?: unknown;
    readonly contentInsetEndAdjustment?: { readonly get: () => number; readonly value: number };
    readonly keyboardOffset?: number;
  },
}));

const slot = vi.hoisted(
  () =>
    ({ children }: { readonly children?: ReactNode }) =>
      createElement("div", null, children),
);

vi.mock("react-native", () => ({
  Pressable: slot,
  View: slot,
}));
vi.mock("react-native-keyboard-controller", () => ({ KeyboardStickyView: slot }));
vi.mock("react-native-reanimated", () => ({
  useSharedValue: (initial: number) => ({
    value: initial,
    get() {
      return this.value;
    },
    set(next: number) {
      this.value = next;
    },
  }),
  useAnimatedReaction: (prepare: () => number, react: (next: number) => void) => {
    react(prepare());
  },
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: slot,
  useViewabilityAmount: () => {},
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ isFocused: () => true }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => new Map(),
}));
vi.mock("../threads/ChatList", () => ({
  ChatList: (props: {
    readonly contentContainerStyle?: unknown;
    readonly contentInsetEndAdjustment?: { readonly get: () => number; readonly value: number };
    readonly keyboardOffset?: number;
  }) => {
    state.chatListProps = props;
    return createElement("div", { "data-testid": "chat-list" });
  },
}));
vi.mock("../threads/phone/OverMessageBox", () => ({
  JumpPill: () => null,
  LiftedOverlay: slot,
}));
vi.mock("../threads/useMessageTimeFormatter", () => ({
  useMessageTimeFormatter: () => () => "12:04",
}));
vi.mock("../layout/useAndroidPhone", () => ({
  useAndroidPhone: () => state.phone,
}));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "zh-CN" }));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => Date.parse("2027-01-01T12:00:00Z") }));
vi.mock("../../lib/appState", () => ({
  isAppActive: () => true,
  useReduceMotionEnabled: () => false,
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: slot }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success", value: null }),
}));
vi.mock("../../state/entities", () => ({ readThreadShell: () => undefined }));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { roomLinkThreadsAtom: () => "threads" },
}));
vi.mock("../../state/rooms", () => ({
  roomsEnvironment: { history: "history", markOwnerRead: "markOwnerRead" },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("./roomTaskboards", () => ({ useRoomTaskboards: () => ({ tasks: new Map() }) }));
vi.mock("./PendingRoomRequestItem", () => ({
  PendingRoomRequestItem: () => null,
  mountedApprovalDetail: () => undefined,
}));
vi.mock("./RoomLive", () => ({ RoomLiveFooter: () => null, RoomTimelineNode: slot }));
vi.mock("./RoomMessage", () => ({ RoomMessage: () => null }));
vi.mock("./phone/PhoneRoomMessage", () => ({ OwnerBubble: slot, PhoneRoomMessage: () => null }));
vi.mock("./phone/RoomAsk", () => ({ RoomAsk: () => null }));
vi.mock("../../components/phone/PhoneText", () => ({ PhoneText: slot }));
vi.mock("../../components/phone/phoneTheme", () => ({
  usePhoneColors: () => ({ onAccent: "#000", textMuted: "#666" }),
}));
const emptyMap = vi.hoisted(() => new Map());
vi.mock("../home/phone/homeRequests", () => ({
  homeSends: { subscribe: () => () => {}, snapshot: () => emptyMap },
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: slot }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.phone = true;
  state.chatListProps = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("adds top/bottom padding and end gap above the floating composer on phones", () => {
  const host = EnvironmentId.make("env-1");
  const roomId = RoomId.make("room-1");
  const now = IsoDateTime.make("2027-01-01T12:00:00.000Z");
  const leadSeatId = RoomSeatId.make("seat-lead");
  const leadThreadId = ThreadId.make("thread-lead");
  const detail: ProjectRoomSnapshot = {
    room: {
      id: roomId,
      projectId: ProjectId.make("project-1"),
      title: "Team room",
      leadSeatId,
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
    seats: [
      {
        seatId: leadSeatId,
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
      },
    ],
    entries: [],
    pendingRequests: [],
    latestSeq: 0,
    ownerUnreadCount: 0,
    leadUnreadCount: 0,
  };

  const boxHeight = {
    value: 142,
    get() {
      return this.value;
    },
    set(next: number) {
      this.value = next;
    },
  };

  act(() => {
    root.render(
      createElement(RoomFeed, {
        activity: null,
        approvals: { states: new Map() } as never,
        actions: () => {},
        sent: null,
        jump: 0,
        box: { height: boxHeight as never, bottomInset: 24 },
        showWaiting: { times: 0, key: null },
        inView: new Set<string>(),
        onInViewChange: () => {},
        onReply: () => {},
        host,
        detail,
        online: true,
        foreground: true,
        preview: () => {},
        openThread: () => {},
      }),
    );
  });

  expect(state.chatListProps?.contentContainerStyle).toEqual(PHONE_ROOM_FEED_CONTENT_STYLE);
  expect(PHONE_ROOM_FEED_CONTENT_STYLE.paddingTop).toBeGreaterThanOrEqual(20);
  expect(PHONE_ROOM_FEED_CONTENT_STYLE.paddingBottom).toBeGreaterThanOrEqual(20);
  expect(state.chatListProps?.contentInsetEndAdjustment?.get()).toBe(142 + PHONE_ROOM_FEED_END_GAP);
  expect(state.chatListProps?.keyboardOffset).toBe(24);
});
