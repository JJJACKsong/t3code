import {
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  RunId,
  ThreadId,
  type ProjectRoomEntry,
  type ProjectRoomSeatSummary,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import "~/index.css";
import { roomsEnvironment } from "../../state/rooms";
import { useRightPanelStore } from "../../rightPanelStore";
import { ChatCanvas } from "../chat/ChatCanvas";
import { createChatCanvasStore } from "../chat/canvasStore";
import { ThreadDetailsCard } from "../chat/ThreadDetailsCard";
import { PopoverCreateHandle } from "../ui/popover";
import { RoomModeBar } from "./RoomModeBar";
import { SidebarRoomMemberRows } from "../sidebar/SidebarRoomGroupBar";
import { RoomGroupChatView } from "./RoomGroupChatView";
import { RoomSettingsDialog } from "./RoomSettingsDialog";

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

it("keeps native room replies and controls clear of the inline card and reclaims its space", async () => {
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
        <RoomModeBar
          {...props}
          activeThreadId={LEAD_THREAD_ID}
          mode="chat"
          onModeChange={() => {}}
        />
        <RoomGroupChatView
          {...props}
          messages={[
            { threadId: LEAD_THREAD_ID, runId, role: "assistant", streaming: false, text },
          ]}
        />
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
  const bar = canvas.querySelector<HTMLElement>('[data-testid="room-mode-bar"]')!;
  const card = () => canvas.querySelector('[data-thread-details-panel="inline"]');
  await expect.poll(() => card()).not.toBeNull();
  const edge = card()!.getBoundingClientRect().left;
  expect(chat.getBoundingClientRect().right).toBeLessThan(edge);
  expect(bar.getBoundingClientRect().right).toBeLessThan(edge);
  const owner = chat.querySelector('[data-testid="room-chat-owner-bubble"] .chat-markdown')!;
  expect(owner.getBoundingClientRect().right).toBeLessThan(edge);
  expect(owner.textContent).toContain("My message");
  expect(chat.querySelectorAll("li")).toHaveLength(2);
  expect(chat.textContent).toContain("Last sentence.");
  await userEvent.click(screen.getByRole("button", { name: "Search loaded room messages" }));
  await userEvent.fill(screen.getByRole("searchbox"), "Last sentence");
  await expect.element(screen.getByText("1/1").first()).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Close find" }));
  const setOpen = (open: boolean) =>
    act(() => useRightPanelStore.getState().setThreadPanelOpen(threadRef, "inline", open));
  canvas.parentElement!.style.width = "1050px";
  await expect
    .poll(() => chat.getBoundingClientRect().right)
    .toBeLessThan(card()!.getBoundingClientRect().left);
  expect(bar.getBoundingClientRect().right).toBeLessThan(card()!.getBoundingClientRect().left);
  const withCard = chat.getBoundingClientRect().right;
  await setOpen(false);
  expect(chat.getBoundingClientRect().right).toBeGreaterThan(withCard);
  expect(card()).toBeNull();
  await setOpen(true);
  canvas.parentElement!.style.width = "600px";
  await expect.poll(() => card()).toBeNull();
  expect(chat.clientWidth).toBeGreaterThan(480);
  expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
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
  const fillerEntries: ProjectRoomEntry[] = Array.from({ length: 24 }, (_, idx) => ({
    seq: idx + 2,
    id: RoomEntryId.make(`e${idx + 2}`),
    roomId: ROOM_ID,
    kind: "agent_post" as const,
    fromSeatId: LEAD_SEAT_ID,
    fromHandle: "lead",
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room" as const,
    sourceThreadId: LEAD_THREAD_ID,
    sourceRunId: null,
    runStatus: null,
    text: `Progress update line ${idx + 1}\nDetails for item ${idx + 1}`,
    createdAt: NOW,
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
        canOperate
        onOpenThread={() => {}}
      />
    </div>,
  );

  const ownerBubble = screen.container.querySelector('[data-testid="room-chat-owner-bubble"]');
  expect(ownerBubble).not.toBeNull();
  expect(ownerBubble?.querySelector(".chat-markdown")).toBeNull();
  expect(ownerBubble?.textContent).toContain("shot.png");

  const scroller = screen.container.querySelector(
    '[data-testid="room-chat-scroll-container"]',
  ) as HTMLDivElement;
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
  await expect.element(screen.getByLabelText("Relay hop limit")).toHaveValue(24);
});

it("renders sidebar member permission badge, watermark percent, and unknown usage state", async () => {
  const roId = ThreadId.make("thread:ro");
  const wtId = ThreadId.make("thread:wt");
  const makeShell = (id: ThreadId, title: string) =>
    ({
      environmentId: ENV_ID,
      id,
      projectId: PROJECT_ID,
      title,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      latestRun: null,
    }) as unknown as EnvironmentThreadShell;

  const summaryMap = new Map<string, ProjectRoomSeatSummary>([
    [
      `${ENV_ID}:${roId}`,
      {
        seatId: RoomSeatId.make("s-ro"),
        handle: RoomHandle.make("reviewer"),
        name: "Reviewer",
        role: "seat",
        workspaceMode: "read_only",
        state: "idle",
        contextGeneration: 2,
        contextRatio: 0.62,
        contextLevel: "warn",
      },
    ],
    [
      `${ENV_ID}:${wtId}`,
      {
        seatId: RoomSeatId.make("s-wt"),
        handle: RoomHandle.make("coder"),
        name: "Coder",
        role: "seat",
        workspaceMode: "worktree",
        state: "working",
        contextGeneration: 1,
        contextRatio: null,
        contextLevel: "ok",
        contextUsageUnknown: true,
      },
    ],
  ]);

  await using screen = await render(
    <SidebarRoomMemberRows
      roomId={ROOM_ID}
      members={[makeShell(roId, "Reviewer Thread"), makeShell(wtId, "Coder Thread")]}
      seatSummaryByThreadKey={summaryMap}
      projectTitleByKey={new Map()}
      activeThreadKey={null}
      onOpenThread={() => {}}
    />,
  );

  await expect.element(screen.getByText("@reviewer")).toBeVisible();
  await expect.element(screen.getByText("RO")).toBeVisible();
  await expect.element(screen.getByText("62% · G2")).toBeVisible();
  await expect.element(screen.getByText("@coder")).toBeVisible();
  await expect.element(screen.getByText("Worktree")).toBeVisible();
  await expect.element(screen.getByText("? · G1")).toBeVisible();
});

it("keeps frozen whiteboard draft when remote whiteboard updates until Reload latest is clicked", async () => {
  await using screen = await render(
    <RoomGroupChatView
      environmentId={ENV_ID}
      detail={makeSnapshot({ whiteboard: "Manual V1", whiteboardVersion: 1 })}
      canOperate
      onOpenThread={() => {}}
    />,
  );

  await userEvent.click(screen.getByRole("button", { name: /Whiteboard/i }));
  const textarea = screen.getByRole("textbox");
  await expect.element(textarea).toHaveValue("Manual V1");

  await screen.rerender(
    <RoomGroupChatView
      environmentId={ENV_ID}
      detail={makeSnapshot({ whiteboard: "Member V2", whiteboardVersion: 2 })}
      canOperate
      onOpenThread={() => {}}
    />,
  );
  await expect.element(textarea).toHaveValue("Manual V1");

  await userEvent.click(screen.getByRole("button", { name: /Reload latest/i }));
  await expect.element(textarea).toHaveValue("Member V2");
});

it("prepends earlier room messages without moving the reader or acknowledging hidden content", async () => {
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
  const scroller = screen.getByTestId("room-chat-scroll-container").element();
  using _focus = vi.spyOn(scroller.ownerDocument, "hasFocus").mockReturnValue(true);
  using _timers = fakeTimers();
  await act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(acknowledge).not.toHaveBeenCalled();
  await act(() => {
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
