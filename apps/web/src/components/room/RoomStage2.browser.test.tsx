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

it("prepends earlier room messages without moving the reader or acknowledging hidden content", async () => {
  const entry = (seq: number): ProjectRoomEntry => ({
    seq,
    id: RoomEntryId.make("entry-" + seq),
    roomId: ROOM_ID,
    kind: "agent_post",
    fromSeatId: RoomSeatId.make("seat:worker"),
    fromHandle: "worker",
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room",
    sourceThreadId: ThreadId.make("thread:worker"),
    sourceRunId: null,
    runStatus: null,
    text: "Event " + seq,
    createdAt: new Date(Date.parse(NOW) + seq * 1000).toISOString(),
  });
  const detail = makeSnapshot({
    entries: Array.from({ length: 100 }, (_, index) => entry(index + 25)),
    latestSeq: 124,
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
  const outer = screen.getByTestId("room-chat-scroll-container").element();
  const findScroller = () =>
    Array.from(outer.querySelectorAll("div")).find((el) => el.scrollHeight > el.clientHeight) ??
    outer;
  await expect.poll(() => findScroller().scrollHeight > findScroller().clientHeight).toBe(true);
  const scroller = findScroller();
  using _focus = vi.spyOn(scroller.ownerDocument, "hasFocus").mockReturnValue(true);
  using _timers = fakeTimers();
  await act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(acknowledge).not.toHaveBeenCalled();
  await act(() => {
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
  await screen.rerender(room(false));
  await act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(acknowledge).not.toHaveBeenCalled();
  await act(async () => {
    (screen.getByRole("button", { name: "Load earlier turns" }).element() as HTMLElement).click();
  });
  expect(requestHistory).toHaveBeenCalledWith(expect.anything(), {
    environmentId: ENV_ID,
    input: { roomId: ROOM_ID, beforeSeq: 25, limit: 100 },
  });
  const pane = outer.parentElement!;
  pane.setAttribute("inert", "");
  await act(() => {
    scroller.scrollTop = scroller.scrollHeight;
    scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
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
  // Virtualized list keeps mounted DOM bounded instead of rendering all 100+ rows at once.
  expect(outer.querySelectorAll("[data-room-seq]").length).toBeLessThan(60);
  const nextRoom = makeSnapshot();
  await screen.rerender(
    room(true, { ...nextRoom, room: { ...nextRoom.room, id: RoomId.make("other-room") } }),
  );
  expect(screen.container.querySelector("[data-room-seq]")).toBeNull();
});
