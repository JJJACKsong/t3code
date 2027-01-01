import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { taskboardEnvironment } from "~/taskboard/taskboardAtoms";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import {
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomEntry,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import "~/index.css";
import { roomsEnvironment } from "../../state/rooms";
import { useRightPanelStore } from "../../rightPanelStore";
import { ChatCanvas } from "../chat/ChatCanvas";
import { openThreadFind } from "../chat/threadFindStore";
import { createChatCanvasStore } from "../chat/canvasStore";
import { ThreadDetailsCard } from "../chat/ThreadDetailsCard";
import { PopoverCreateHandle } from "../ui/popover";
import { RoomGroupChatView } from "./RoomGroupChatView";
import { RoomSettingsDialog } from "./RoomSettingsDialog";
import { RoomWhiteboard } from "./RoomWhiteboard";

const NOW = IsoDateTime.make("2026-12-23T06:00:00.000Z");
const ENV_ID = EnvironmentId.make("env:local");
const ROOM_ID = RoomId.make("room:stage2");
const PROJECT_ID = ProjectId.make("proj:1");
const LEAD_THREAD_ID = ThreadId.make("thread:lead");
const LEAD_SEAT_ID = RoomSeatId.make("seat:lead");

function makeSnapshot(overrides?: {
  readonly title?: string;
  readonly whiteboard?: string;
  readonly whiteboardVersion?: number;
  readonly entries?: ReadonlyArray<ProjectRoomEntry>;
  readonly ownerLastReadSeq?: number;
  readonly latestSeq?: number;
  readonly hopBudgetPerHumanTurn?: number;
}): ProjectRoomSnapshot {
  const leadSeat: ProjectRoomSeatView = {
    seatId: LEAD_SEAT_ID,
    roomId: ROOM_ID,
    handle: RoomHandle.make("lead"),
    name: "Lead",
    responsibility: "Coordinate",
    role: "lead",
    targetProjectId: PROJECT_ID,
    environmentId: ENV_ID,
    threadId: LEAD_THREAD_ID,
    workspaceMode: "local",
    letCook: true,
    lastSeenSeq: 0,
    directoryVersionSeen: 1,
    createdAt: NOW,
    threadTitle: "Lead",
    projectTitle: "t3code",
    modelSelection: null,
    state: "idle",
    activeRunSummary: null,
    unreadCount: 0,
    worktreePath: null,
    branch: null,
    latestTurnSummary: null,
    pendingRequestCount: 0,
  };
  return {
    room: {
      id: ROOM_ID,
      projectId: PROJECT_ID,
      title: overrides?.title ?? "Production Room",
      leadSeatId: LEAD_SEAT_ID,
      leadThreadId: LEAD_THREAD_ID,
      directoryVersion: 1,
      whiteboardVersion: overrides?.whiteboardVersion ?? 1,
      ownerLastReadSeq: overrides?.ownerLastReadSeq ?? 0,
      whiteboard: overrides?.whiteboard ?? "Goals",
      rules: "",
      wakePolicy: "bench_only",
      hopBudgetPerHumanTurn: overrides?.hopBudgetPerHumanTurn ?? 4,
      hopsUsedSinceHuman: 0,
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: null,
      pausedAt: null,
    },
    seats: [leadSeat],
    entries: [...(overrides?.entries ?? [])],
    pendingRequests: [],
    latestSeq: overrides?.latestSeq ?? 0,
    ownerUnreadCount: Math.max(0, (overrides?.latestSeq ?? 0) - (overrides?.ownerLastReadSeq ?? 0)),
    leadUnreadCount: 0,
  };
}

it("gives the whole chat column to messages, clear of the inline card, and reclaims its space", async () => {
  const threadRef = { environmentId: ENV_ID, threadId: LEAD_THREAD_ID };
  const runId = RunId.make("run:lead");
  const summary: ProjectRoomEntry = {
    seq: 1,
    id: RoomEntryId.make("summary"),
    roomId: ROOM_ID,
    kind: "turn_summary",
    fromSeatId: LEAD_SEAT_ID,
    fromHandle: "lead",
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room",
    sourceThreadId: LEAD_THREAD_ID,
    sourceRunId: runId,
    runStatus: "completed",
    text: "Summary…",
    createdAt: NOW,
  };
  const detail = makeSnapshot({
    entries: [
      summary,
      {
        ...summary,
        seq: 2,
        id: RoomEntryId.make("owner"),
        kind: "owner_message",
        fromSeatId: null,
        fromHandle: "owner",
        runStatus: null,
        text: "My message",
      },
    ],
  });
  const text = "### Plan\n\n- First\n- Second\n\n" + "Long reply ".repeat(80) + "Last sentence.";
  const ownerMessage: OrchestrationV2ConversationMessage = {
    id: MessageId.make("msg-owner"),
    threadId: LEAD_THREAD_ID,
    runId,
    nodeId: null,
    role: "user",
    text: "My message",
    attachments: [],
    streaming: false,
    createdBy: "user",
    creationSource: "web",
    createdAt: DateTime.makeUnsafe("2026-12-23T06:00:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-23T06:00:00.000Z"),
  };
  const autoMessage: OrchestrationV2ConversationMessage = {
    ...ownerMessage,
    id: MessageId.make("msg-auto"),
    text: "Background subtask done",
    createdAt: DateTime.makeUnsafe("2026-12-23T06:00:01.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-23T06:00:01.000Z"),
    delegatedCompletion: {
      parentRunId: runId,
      generation: 1,
      taskIds: [NodeId.make("node-bg")],
    },
  };
  const assistantMessage: OrchestrationV2ConversationMessage = {
    ...ownerMessage,
    id: MessageId.make("msg-assistant"),
    role: "assistant",
    text,
    createdAt: DateTime.makeUnsafe("2026-12-23T06:00:02.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-23T06:00:02.000Z"),
  };
  const props = { environmentId: ENV_ID, detail, canOperate: false, onOpenThread: () => {} };
  await using screen = await render(
    <div style={{ display: "flex", width: 1600, height: 700 }}>
      <ChatCanvas
        store={createChatCanvasStore()}
        threadRef={threadRef}
        preview={null}
        composerOverlayElement={null}
        rightPanelOpen={false}
      >
        <RoomGroupChatView {...props} messages={[ownerMessage, autoMessage, assistantMessage]} />
        <ThreadDetailsCard
          threadRef={threadRef}
          anchor={{ current: null }}
          handle={PopoverCreateHandle()}
          contentKey="room"
        >
          {() => <div style={{ height: 400 }}>Details</div>}
        </ThreadDetailsCard>
      </ChatCanvas>
    </div>,
  );
  const canvas = screen.container.querySelector<HTMLElement>("[data-chat-canvas]")!;
  const chat = canvas.querySelector<HTMLElement>('[data-testid="room-group-chat-view"]')!;
  const strip = chat.querySelector('[data-testid="room-member-status-strip"]');
  expect(strip).not.toBeNull();
  expect(strip?.firstElementChild?.getAttribute("data-room-lead")).toBe("true");
  const leadBubble = chat.querySelector(
    '[data-testid="room-chat-member-bubble"][data-room-lead="true"]',
  );
  expect(leadBubble).not.toBeNull();
  const leadBadge = leadBubble?.querySelector('[data-testid="room-lead-badge"]');
  expect(leadBadge).not.toBeNull();
  expect(leadBadge?.className).toContain("dark:text-info-foreground");
  expect(chat.textContent).not.toContain("Whiteboard");
  expect(chat.textContent).toContain("1 updates");
  const card = () => canvas.querySelector('[data-thread-details-panel="inline"]');
  await expect.poll(() => card()).not.toBeNull();
  const edge = card()!.getBoundingClientRect().left;
  expect(chat.getBoundingClientRect().right).toBeLessThan(edge);
  const owner = chat.querySelector('[data-testid="room-chat-owner-bubble"] .chat-markdown')!;
  expect(owner.getBoundingClientRect().right).toBeLessThan(edge);
  expect(owner.textContent).toContain("My message");
  const bubble = owner.closest<HTMLElement>("[data-room-seq]")!;
  await expect.poll(() => bubble.style.contentVisibility).toBe("auto");
  expect(bubble.style.containIntrinsicHeight).toMatch(/^auto [1-9]/);
  expect(chat.querySelectorAll("li")).toHaveLength(2);
  expect(chat.textContent).toContain("Last sentence.");
  await act(() => openThreadFind(scopedThreadKey(threadRef)));
  await userEvent.fill(screen.getByRole("searchbox"), "Last sentence");
  await expect.element(screen.getByText("1/1").first()).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Close find" }));
  const setOpen = (open: boolean) =>
    act(() => useRightPanelStore.getState().setThreadPanelOpen(threadRef, "inline", open));
  canvas.parentElement!.style.width = "1050px";
  await expect
    .poll(() => chat.getBoundingClientRect().right)
    .toBeLessThan(card()!.getBoundingClientRect().left);
  const withCard = chat.getBoundingClientRect().right;
  await setOpen(false);
  expect(chat.getBoundingClientRect().right).toBeGreaterThan(withCard);
  expect(card()).toBeNull();
  await setOpen(true);
  canvas.parentElement!.style.width = "600px";
  await expect.poll(() => card()).toBeNull();
  expect(chat.clientWidth).toBeGreaterThan(480);
});

it("renders image-only owner message without an empty text bubble and shows back-to-bottom when scrolled up", async () => {
  const imageEntry: ProjectRoomEntry = {
    seq: 1,
    id: RoomEntryId.make("e1"),
    roomId: ROOM_ID,
    kind: "owner_message",
    fromSeatId: null,
    fromHandle: "owner",
    toHandles: ["lead"],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room",
    sourceThreadId: LEAD_THREAD_ID,
    sourceRunId: null,
    runStatus: null,
    artifactRefs: [
      {
        path: "att:photo-1",
        label: "shot.png",
        type: "image",
        attachmentId: "photo-1",
        mimeType: "image/png",
      },
    ],
    text: "",
    createdAt: NOW,
  };
  const imageMsg: OrchestrationV2ConversationMessage = {
    id: MessageId.make("msg-img"),
    threadId: LEAD_THREAD_ID,
    runId: null,
    nodeId: null,
    role: "user",
    text: "",
    attachments: [
      {
        type: "image",
        id: "photo-1",
        name: "shot.png",
        mimeType: "image/png",
        sizeBytes: 123,
      },
    ],
    streaming: false,
    createdBy: "user",
    creationSource: "web",
    createdAt: DateTime.makeUnsafe("2026-12-23T06:00:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-23T06:00:00.000Z"),
  };
  const fillerEntries: ProjectRoomEntry[] = Array.from({ length: 24 }, (_, idx) => ({
    seq: idx + 2,
    id: RoomEntryId.make(`e${idx + 2}`),
    roomId: ROOM_ID,
    kind: "agent_post" as const,
    fromSeatId: RoomSeatId.make("seat:worker"),
    fromHandle: "worker",
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room" as const,
    sourceThreadId: ThreadId.make("thread:worker"),
    sourceRunId: null,
    runStatus: null,
    text: `Progress update line ${idx + 1}\nDetails for item ${idx + 1}`,
    createdAt: new Date(Date.parse(NOW) + (idx + 1) * 1000).toISOString(),
  }));

  await using screen = await render(
    <div style={{ height: "320px", display: "flex", flexDirection: "column" }}>
      <RoomGroupChatView
        environmentId={ENV_ID}
        detail={makeSnapshot({
          entries: [imageEntry, ...fillerEntries],
          ownerLastReadSeq: 25,
          latestSeq: 25,
        })}
        messages={[imageMsg]}
        canOperate
        onOpenThread={() => {}}
      />
    </div>,
  );

  const ownerBubble = async () => {
    const outer = screen.container.querySelector(
      '[data-testid="room-chat-scroll-container"]',
    ) as HTMLDivElement;
    const findScroller = () =>
      Array.from(outer.querySelectorAll("div")).find((el) => el.scrollHeight > el.clientHeight) ??
      outer;
    await expect.poll(() => findScroller().scrollHeight > findScroller().clientHeight).toBe(true);
    const scroller = findScroller();
    await expect
      .poll(() => {
        scroller.scrollTop = 0;
        scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
        return screen.container.querySelector('[data-testid="room-chat-owner-bubble"]');
      })
      .not.toBeNull();
    return {
      scroller,
      ownerBubble: screen.container.querySelector('[data-testid="room-chat-owner-bubble"]')!,
    };
  };
  const { scroller, ownerBubble: bubble } = await ownerBubble();
  expect(bubble.querySelector(".chat-markdown")).toBeNull();
  expect(bubble.textContent).toContain("shot.png");
  expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
  scroller.scrollTop = 0;
  scroller.dispatchEvent(new Event("scroll", { bubbles: true }));

  const backToBottom = screen.getByRole("button", { name: /Back to bottom/i });
  await expect.element(backToBottom).toBeVisible();
  await userEvent.click(backToBottom);
  await expect.element(backToBottom).not.toBeInTheDocument();

  const show = (id: string, read: number, entries: ProjectRoomEntry[]) => {
    const detail = makeSnapshot({ entries, latestSeq: 25, ownerLastReadSeq: read });
    return (
      <div style={{ height: 320, display: "flex", flexDirection: "column" }}>
        <RoomGroupChatView
          environmentId={ENV_ID}
          detail={{ ...detail, room: { ...detail.room, id: RoomId.make(id) } }}
          canOperate={false}
          onOpenThread={() => {}}
        />
      </div>
    );
  };
  await screen.rerender(show("late", 5, []));
  await screen.rerender(show("late", 5, fillerEntries));
  const boundary = () =>
    screen.getByTestId("room-unread").element().nextElementSibling?.getAttribute("data-room-seq");
  expect(boundary()).toBe("6");
  const line = screen.getByTestId("room-unread").element();
  expect(
    Math.abs(
      line.getBoundingClientRect().top -
        screen.getByTestId("room-chat-scroll-container").element().getBoundingClientRect().top -
        12,
    ),
  ).toBeLessThan(2);
  await screen.rerender(show("late", 25, fillerEntries));
  expect(boundary()).toBe("6");
  await screen.rerender(show("another", 12, fillerEntries));
  expect(boundary()).toBe("13");
});

it("refreshes RoomSettingsDialog form values when reopened with updated room state", async () => {
  const initialDetail = makeSnapshot({ title: "Old Title", hopBudgetPerHumanTurn: 4 });
  const updatedDetail = makeSnapshot({ title: "Fresh Title", hopBudgetPerHumanTurn: 24 });

  await using screen = await render(
    <RoomSettingsDialog
      open
      onOpenChange={() => {}}
      environmentId={ENV_ID}
      detail={initialDetail}
    />,
  );

  const titleInput = screen.getByLabelText("Room title");
  await expect.element(titleInput).toHaveValue("Old Title");
  await userEvent.clear(titleInput);
  await userEvent.type(titleInput, "Stale Local Edit");

  await screen.rerender(
    <RoomSettingsDialog
      open={false}
      onOpenChange={() => {}}
      environmentId={ENV_ID}
      detail={updatedDetail}
    />,
  );
  await screen.rerender(
    <RoomSettingsDialog
      open
      onOpenChange={() => {}}
      environmentId={ENV_ID}
      detail={updatedDetail}
    />,
  );

  await expect.element(screen.getByLabelText("Room title")).toHaveValue("Fresh Title");
  await expect.element(screen.getByLabelText("Agent handoffs per message")).toHaveValue(24);
});

it("keeps frozen whiteboard draft when remote whiteboard updates until Reload latest is clicked", async () => {
  const board = (whiteboard: string, whiteboardVersion: number) => (
    <RoomWhiteboard
      environmentId={ENV_ID}
      room={makeSnapshot({ whiteboard, whiteboardVersion }).room}
      canOperate
    />
  );
  await using screen = await render(board("Manual V1", 1));

  // Closed, it is one preview line.
  await expect.element(screen.getByText("Manual V1")).toBeVisible();
  expect(screen.getByRole("textbox").elements()).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: /Whiteboard/i }));
  const textarea = screen.getByRole("textbox");
  await expect.element(textarea).toHaveValue("Manual V1");

  await screen.rerender(board("Member V2", 2));
  await expect.element(textarea).toHaveValue("Manual V1");

  await userEvent.click(screen.getByRole("button", { name: /Reload latest/i }));
  await expect.element(textarea).toHaveValue("Member V2");
});

const entry = (seq: number): ProjectRoomEntry => ({
  seq,
  id: RoomEntryId.make("entry-" + seq),
  roomId: ROOM_ID,
  kind: "system",
  fromSeatId: null,
  fromHandle: "system",
  toHandles: [],
  wokenHandles: [],
  proposedWakeHandles: [],
  proposalApprovedAt: null,
  visibility: "room",
  sourceThreadId: null,
  sourceRunId: null,
  runStatus: null,
  text: "Event " + seq,
  createdAt: NOW,
});
it("prepends earlier room messages without moving the reader or acknowledging hidden content", async () => {
  const detail = makeSnapshot({
    entries: Array.from({ length: 100 }, (_, index) => entry(index + 25)),
    latestSeq: 124,
    ownerLastReadSeq: 24,
  });
  using requestHistory = vi
    .spyOn(roomsEnvironment.history, "run")
    .mockReturnValue(Effect.succeed(makeSnapshot({ entries: [entry(2), entry(18)] })));
  using acknowledge = vi
    .spyOn(roomsEnvironment.markOwnerRead, "run")
    .mockReturnValue(Effect.succeed(detail));
  const room = (background: boolean, snapshot = detail) => (
    <div style={{ height: "400px", display: "flex", flexDirection: "column" }}>
      <RoomGroupChatView
        environmentId={ENV_ID}
        detail={snapshot}
        background={background}
        canOperate
        onOpenThread={() => {}}
      />
    </div>
  );
  await using screen = await render(room(true));
  const scroller = screen.getByTestId("room-chat-scroll-container").element();
  using _focus = vi.spyOn(scroller.ownerDocument, "hasFocus").mockReturnValue(true);
  using _timers = fakeTimers();
  await act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(acknowledge).not.toHaveBeenCalled();
  await act(() => {
    scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -100 }));
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll"));
  });
  await screen.rerender(room(false));
  await act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(acknowledge).not.toHaveBeenCalled();
  const top = () =>
    screen.getByText("Event 25", { exact: true }).element().getBoundingClientRect().top;
  const before = top();
  await act(async () => {
    (screen.getByRole("button", { name: "Load earlier turns" }).element() as HTMLElement).click();
  });
  expect(requestHistory).toHaveBeenCalledWith(expect.anything(), {
    environmentId: ENV_ID,
    input: { roomId: ROOM_ID, beforeSeq: 25, limit: 100 },
  });
  expect(scroller.textContent).toContain("Event 18");
  expect(Math.abs(top() - before)).toBeLessThan(2);
  const pane = scroller.parentElement!;
  pane.setAttribute("inert", "");
  await act(() => {
    scroller.scrollTop = scroller.scrollHeight;
    scroller.dispatchEvent(new Event("scroll"));
  });
  // The prepended rows can still be waiting for ResizeObserver to reconcile the new bottom.
  await expect
    .element(screen.getByTestId("room-chat-scroll-bottom-button"))
    .not.toBeInTheDocument();
  await act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(acknowledge).not.toHaveBeenCalled();
  await act(async () => {
    pane.removeAttribute("inert");
  });
  await act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(acknowledge).toHaveBeenCalledWith(expect.anything(), {
    environmentId: ENV_ID,
    input: { roomId: ROOM_ID, seq: 124 },
  });
  for (const first of [26, 125, 126]) {
    const entries = Array.from({ length: 100 }, (_, index) => entry(first + index));
    await screen.rerender(room(true, makeSnapshot({ entries, latestSeq: first + 99 })));
  }
  expect(scroller.querySelectorAll("[data-room-seq]")).toHaveLength(203);
  expect(scroller.querySelector('[data-room-seq="125"]')).not.toBeNull();
  const nextRoom = makeSnapshot();
  await screen.rerender(
    room(true, { ...nextRoom, room: { ...nextRoom.room, id: RoomId.make("other-room") } }),
  );
  expect(screen.container.querySelector("[data-room-seq]")).toBeNull();
});

it("does not re-trigger the new-message dot after advancing the room window past seen entries", async () => {
  const initialEntries = Array.from({ length: 10 }, (_, index) => member(index + 1));
  const initial = makeSnapshot({
    entries: initialEntries,
    latestSeq: 10,
    ownerLastReadSeq: 10,
  });
  await using screen = await render(conversation(initial));
  const scroller = screen.getByTestId("room-chat-scroll-container").element();
  await act(() => {
    scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -100 }));
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll"));
  });

  // Slide window forward with no fresh seq past 10.
  const slidEntries = Array.from({ length: 10 }, (_, index) => member(index + 2)).filter(
    (item) => item.seq <= 10,
  );
  await screen.rerender(
    conversation(makeSnapshot({ entries: slidEntries, latestSeq: 10, ownerLastReadSeq: 10 })),
  );
  const jumpButton = () =>
    screen.container.querySelector('[data-testid="room-chat-scroll-bottom-button"]');
  expect(jumpButton()?.querySelector("span.rounded-full") ?? null).toBeNull();

  // New entry triggers the dot once; re-rendering the same entry does not re-trigger it.
  const withNew = [...slidEntries, member(11)];
  await screen.rerender(
    conversation(makeSnapshot({ entries: withNew, latestSeq: 11, ownerLastReadSeq: 10 })),
  );
  await vi.waitFor(() =>
    expect(jumpButton()?.querySelector("span.rounded-full") ?? null).not.toBeNull(),
  );
});

const member = (seq: number): ProjectRoomEntry => ({
  ...entry(seq),
  kind: "agent_post",
  fromSeatId: LEAD_SEAT_ID,
  fromHandle: "lead",
  sourceThreadId: LEAD_THREAD_ID,
});
const windowEnding = (end: number, read: number) =>
  makeSnapshot({
    entries: Array.from({ length: Math.min(end, 100) }, (_, i) =>
      member(Math.max(1, end - 99) + i),
    ),
    latestSeq: end,
    ownerLastReadSeq: read,
  });
const conversation = (detail: ProjectRoomSnapshot, canOperate = false) => (
  <div style={{ height: 320, display: "flex", flexDirection: "column" }}>
    <RoomGroupChatView
      detail={detail}
      environmentId={ENV_ID}
      canOperate={canOperate}
      onOpenThread={() => {}}
    />
  </div>
);
function pages() {
  return vi
    .spyOn(roomsEnvironment.history, "run")
    .mockImplementation((_registry, { input }) =>
      Effect.succeed(windowEnding(input.beforeSeq! - 1, 0)),
    );
}
it("positions the first unread after three history pages", async () => {
  using history = pages();
  const detail = windowEnding(301, 0);
  using acknowledge = vi
    .spyOn(roomsEnvironment.markOwnerRead, "run")
    .mockReturnValue(Effect.succeed(detail));
  await using screen = await render(conversation(detail, true));
  await expect.element(screen.getByTestId("room-unread")).toBeVisible();
  expect(history.mock.calls.map((call) => call[1].input.beforeSeq)).toEqual([202, 102, 2]);
  expect(
    screen.getByTestId("room-unread").element().nextElementSibling?.getAttribute("data-room-seq"),
  ).toBe("1");
  const scroller = screen.getByTestId("room-chat-scroll-container").element();
  using _focus = vi.spyOn(scroller.ownerDocument, "hasFocus").mockReturnValue(true);
  expect(acknowledge).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Back to bottom" }).click();
  await vi.waitFor(() =>
    expect(acknowledge).toHaveBeenCalledWith(expect.anything(), {
      environmentId: ENV_ID,
      input: { roomId: ROOM_ID, seq: 301 },
    }),
  );
});
it("reconnects across a disjoint window at the first unread", async () => {
  using history = pages();
  await using screen = await render(conversation(windowEnding(100, 100)));
  await screen.rerender(conversation(windowEnding(301, 100)));
  await expect.element(screen.getByTestId("room-unread")).toBeVisible();
  expect(
    screen.getByTestId("room-unread").element().nextElementSibling?.getAttribute("data-room-seq"),
  ).toBe("101");
  expect(history).toHaveBeenCalled();
  const line = screen.getByTestId("room-unread").element();
  expect(
    Math.abs(
      line.getBoundingClientRect().top -
        screen.getByTestId("room-chat-scroll-container").element().getBoundingClientRect().top -
        12,
    ),
  ).toBeLessThan(2);
});

it("ignores a previous window's failed page during reconnect", async () => {
  const gate = Promise.withResolvers<void>();
  using history = pages();
  history.mockImplementationOnce(() =>
    Effect.promise(() => gate.promise).pipe(Effect.andThen(Effect.die("obsolete page"))),
  );
  await using screen = await render(conversation(windowEnding(201, 0)));
  await vi.waitFor(() => expect(history).toHaveBeenCalledOnce());
  await screen.rerender(conversation(windowEnding(501, 300)));
  await act(async () => gate.resolve());
  await vi.waitFor(() =>
    expect(history.mock.calls.map((c) => c[1].input.beforeSeq)).toEqual([102, 402, 302]),
  );
  await expect.element(screen.getByTestId("room-unread")).toBeVisible();
});

it("keeps the reader's chosen message in place during automatic paging", async () => {
  const gate = Promise.withResolvers<void>();
  using history = pages();
  history.mockImplementationOnce(() =>
    Effect.promise(async () => {
      await gate.promise;
      return windowEnding(201, 0);
    }),
  );
  await using screen = await render(conversation(windowEnding(301, 0)));
  await vi.waitFor(() => expect(history).toHaveBeenCalledOnce());
  const scroller = screen.getByTestId("room-chat-scroll-container").element();
  scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 150 }));
  scroller.scrollTop = 150;
  const row = scroller.querySelector('[data-room-seq="204"]')!;
  const before = row.getBoundingClientRect().top;
  await act(async () => gate.resolve());
  await expect.element(screen.getByTestId("room-unread")).toBeVisible();
  expect(Math.abs(row.getBoundingClientRect().top - before)).toBeLessThan(2);
});

const boundaryRun = RunId.make("boundary");
function boundarySnapshot(read: number, systemOnly = false) {
  const summary = { ...member(read + 1), kind: "turn_summary" as const, sourceRunId: boundaryRun };
  const tail = Array.from({ length: 99 }, (_, i) => (systemOnly ? entry : member)(read + 2 + i));
  return {
    ...makeSnapshot({ ownerLastReadSeq: read, latestSeq: read + 100, entries: [summary, ...tail] }),
    ownerUnreadCount: systemOnly ? 0 : 99,
  };
}
it("uses the server's first unread across the page boundary without fetching a read post", async () => {
  using history = pages();
  const detail = { ...boundarySnapshot(1), ownerFirstUnreadSeq: 3 };
  await using screen = await render(conversation(detail));
  expect(
    screen.getByTestId("room-unread").element().nextElementSibling?.getAttribute("data-room-seq"),
  ).toBe("3");
  expect(history).not.toHaveBeenCalled();
});
it("shows no divider for a duplicate boundary summary followed only by system entries", async () => {
  using history = pages();
  await using screen = await render(conversation(boundarySnapshot(1, true)));
  expect(screen.container.querySelector('[data-testid="room-unread"]')).toBeNull();
  expect(history).not.toHaveBeenCalled();
});
it("resolves a legacy boundary summary even across a full page of other seats", async () => {
  using history = pages();
  const older = Array.from({ length: 100 }, (_, i) => ({
    ...member(i + 2),
    fromSeatId: RoomSeatId.make("other"),
    fromHandle: "other",
  }));
  history
    .mockReturnValueOnce(Effect.succeed(makeSnapshot({ entries: older })))
    .mockReturnValueOnce(
      Effect.succeed(makeSnapshot({ entries: [{ ...member(1), sourceRunId: boundaryRun }] })),
    );
  await using screen = await render(conversation(boundarySnapshot(101)));
  await expect.element(screen.getByTestId("room-unread")).toBeVisible();
  expect(
    screen.getByTestId("room-unread").element().nextElementSibling?.getAttribute("data-room-seq"),
  ).toBe("103");
  expect(history.mock.calls.map((call) => call[1].input.beforeSeq)).toEqual([102, 2]);
});
it("stops at an empty legacy page when the boundary summary is unique", async () => {
  using history = pages();
  history.mockReturnValue(Effect.succeed(makeSnapshot()));
  await using screen = await render(
    conversation({ ...boundarySnapshot(5), ownerUnreadCount: 100 }),
  );
  await expect.element(screen.getByTestId("room-unread")).toBeVisible();
  expect(history).toHaveBeenCalledOnce();
  expect(
    screen.getByTestId("room-unread").element().nextElementSibling?.getAttribute("data-room-seq"),
  ).toBe("6");
});

it("does not fetch read pages for an unambiguous legacy post", async () => {
  using history = pages();
  await using screen = await render(conversation(windowEnding(101, 1)));
  expect(
    screen.getByTestId("room-unread").element().nextElementSibling?.getAttribute("data-room-seq"),
  ).toBe("2");
  expect(history).not.toHaveBeenCalled();
});

it.each([0, 24, 420, "search"] as const)(
  "preserves the reading position when task cards arrive (offset in px or mode: %s)",
  async (offset) => {
    const tasks = [1, 2].map((id) => ({
      id,
      title: "Review " + id,
      currentThreadId: LEAD_THREAD_ID,
      status: "doing",
    }));
    const board = Atom.make<AsyncResult.AsyncResult<{ tasks: typeof tasks }>>(
      AsyncResult.initial(),
    );
    using _snapshot = vi.spyOn(taskboardEnvironment, "snapshot").mockReturnValue(board as never);
    const registry = AtomRegistry.make();
    const detail = makeSnapshot({
      entries: [...windowEnding(20, 20).entries, entry(21)],
      latestSeq: 21,
      ownerLastReadSeq: 21,
    });
    await using screen = await render(
      <RegistryContext.Provider value={registry}>{conversation(detail)}</RegistryContext.Provider>,
    );
    const el = screen.getByTestId("room-chat-scroll-container").element();
    const gap = () => el.scrollHeight - el.scrollTop - el.clientHeight;
    await expect.element(screen.getByText("Event 21")).toBeVisible();
    expect(gap()).toBeLessThanOrEqual(1);
    if (offset === "search") {
      await act(() =>
        openThreadFind(scopedThreadKey({ environmentId: ENV_ID, threadId: LEAD_THREAD_ID })),
      );
      await expect.element(screen.getByRole("searchbox")).toBeVisible();
      el.scrollTop = el.scrollHeight;
    } else if (offset) {
      el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -offset }));
      el.scrollTop -= offset;
    }
    const before = el.scrollTop;
    await act(() => registry.set(board, AsyncResult.success({ tasks })));
    await expect.element(screen.getByText("Review 2")).toBeVisible();
    if (offset) {
      await expect.element(screen.getByRole("button", { name: "Back to bottom" })).toBeVisible();
      expect(el.scrollTop).toBe(before);
      if (offset === "search")
        await userEvent.click(screen.getByRole("button", { name: "Close find" }));
    } else {
      await vi.waitFor(() => expect(gap()).toBeLessThanOrEqual(1));
      expect(
        screen.getByText("Event 21").element().getBoundingClientRect().bottom,
      ).toBeLessThanOrEqual(el.getBoundingClientRect().bottom);
    }
  },
);
