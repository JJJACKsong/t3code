import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomEntry,
  type ProjectRoomSeatView,
} from "@t3tools/contracts/room";

import {
  countOwnerUnreadSummaries,
  dedupeRoomEntriesBySourceRunId,
  extractUnconfirmedHandles,
  isRoomMilestone,
  isRoomSeatActive,
  orderSubagentsTree,
  resolveRoomDirectSendTarget,
  selectFailedSeats,
  selectRoomLiveActivity,
  selectRoomStreamingReply,
  selectRoomWork,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
} from "./roomInbox.logic";

const NOW = IsoDateTime.make("2026-12-21T16:00:00.000Z");

function makeSeat(
  overrides: Partial<ProjectRoomSeatView> &
    Pick<ProjectRoomSeatView, "seatId" | "handle" | "state">,
): ProjectRoomSeatView {
  return {
    roomId: RoomId.make("room_1"),
    name: overrides.handle,
    responsibility: "",
    role: "seat",
    targetProjectId: ProjectId.make("proj_1"),
    environmentId: EnvironmentId.make("env_1"),
    threadId: ThreadId.make(`thread_${overrides.seatId}`),
    workspaceMode: "read_only",
    letCook: false,
    lastSeenSeq: 0,
    directoryVersionSeen: 1,
    createdAt: NOW,
    threadTitle: overrides.handle,
    projectTitle: "repo-a",
    modelSelection: null,
    activeRunSummary: null,
    unreadCount: 0,
    worktreePath: null,
    branch: null,
    latestTurnSummary: null,
    pendingRequestCount: 0,
    ...overrides,
  };
}

describe("roomInbox.logic", () => {
  it("prioritizes waiting_owner and error seats ahead of active and idle seats", () => {
    const seats = [
      makeSeat({ seatId: RoomSeatId.make("s1"), handle: RoomHandle.make("idle"), state: "idle" }),
      makeSeat({
        seatId: RoomSeatId.make("s2"),
        handle: RoomHandle.make("worker"),
        state: "working",
      }),
      makeSeat({
        seatId: RoomSeatId.make("s3"),
        handle: RoomHandle.make("lead"),
        role: "lead",
        state: "cooking",
      }),
      makeSeat({
        seatId: RoomSeatId.make("s4"),
        handle: RoomHandle.make("broken"),
        state: "error",
      }),
      makeSeat({
        seatId: RoomSeatId.make("s5"),
        handle: RoomHandle.make("approval"),
        state: "waiting_owner",
      }),
    ];

    expect(sortRoomSeatsByPriority(seats).map((s) => s.handle)).toEqual([
      "approval",
      "broken",
      "lead",
      "worker",
      "idle",
    ]);
    expect(selectFailedSeats(seats).map((s) => s.handle)).toEqual(["broken"]);
  });

  it("counts unread turn summaries strictly against ownerLastReadSeq", () => {
    const entries: ProjectRoomEntry[] = [1, 2, 3].map((seq) => ({
      seq,
      id: RoomEntryId.make(`e${seq}`),
      roomId: RoomId.make("room_1"),
      kind: seq === 2 ? "system" : "turn_summary",
      fromSeatId: null,
      fromHandle: "seat",
      toHandles: [],
      wokenHandles: [],
      proposedWakeHandles: [],
      proposalApprovedAt: null,
      visibility: "room",
      sourceThreadId: ThreadId.make("t1"),
      sourceRunId: null,
      runStatus: "completed",
      text: `summary ${seq}`,
      createdAt: NOW,
    }));

    expect(selectTurnSummaryCards(entries).map((e) => e.seq)).toEqual([3, 1]);
    expect(countOwnerUnreadSummaries(entries, 0)).toBe(2);
    expect(countOwnerUnreadSummaries(entries, 1)).toBe(1);
    expect(countOwnerUnreadSummaries(entries, 3)).toBe(0);
  });

  it("routes direct sends to selected seat without redirecting away by default", () => {
    const lead = makeSeat({
      seatId: RoomSeatId.make("lead"),
      handle: RoomHandle.make("lead"),
      role: "lead",
      state: "cooking",
      letCook: true,
    });
    const director = makeSeat({
      seatId: RoomSeatId.make("dir"),
      handle: RoomHandle.make("导演"),
      state: "idle",
    });

    const defaultTarget = resolveRoomDirectSendTarget({
      activeThreadId: lead.threadId,
      seats: [lead, director],
      selectedSeatId: null,
    });
    expect(defaultTarget?.seatId).toBe(lead.seatId);
    expect(defaultTarget?.isRedirected).toBe(false);

    const redirected = resolveRoomDirectSendTarget({
      activeThreadId: lead.threadId,
      seats: [lead, director],
      selectedSeatId: director.seatId,
    });
    expect(redirected?.threadId).toBe(director.threadId);
    expect(redirected?.handle).toBe("导演");
    expect(redirected?.isRedirected).toBe(true);
    expect(redirected?.state).toBe("idle");
    expect(redirected?.workspaceMode).toBe("read_only");
    expect(
      resolveRoomDirectSendTarget({
        activeThreadId: lead.threadId,
        seats: [lead],
        selectedSeatId: director.seatId,
      }),
    ).toBeNull();
    const remote = {
      ...director,
      threadId: lead.threadId,
      environmentId: EnvironmentId.make("remote"),
    };
    expect(
      resolveRoomDirectSendTarget({
        activeThreadId: lead.threadId,
        activeEnvironmentId: lead.environmentId,
        seats: [lead, remote],
        selectedSeatId: remote.seatId,
      })?.isRedirected,
    ).toBe(true);
  });

  it("carries live seat state and workspaceMode for composer status hints", () => {
    const lead = makeSeat({
      seatId: RoomSeatId.make("lead"),
      handle: RoomHandle.make("lead"),
      role: "lead",
      workspaceMode: "local",
      state: "cooking",
      letCook: true,
    });
    const target = resolveRoomDirectSendTarget({
      activeThreadId: lead.threadId,
      seats: [lead],
      selectedSeatId: null,
    });
    expect(target?.state).toBe("cooking");
    expect(target?.workspaceMode).toBe("local");
    expect(target?.letCook).toBe(true);
  });
});

it("keeps peer task ownership unambiguous and scopes a worker to its own activity", () => {
  const lead = makeSeat({
    seatId: RoomSeatId.make("lead"),
    handle: RoomHandle.make("lead"),
    role: "lead",
    state: "working",
  });
  const remote = makeSeat({
    seatId: RoomSeatId.make("worker"),
    handle: RoomHandle.make("worker"),
    environmentId: EnvironmentId.make("linux"),
    state: "working",
  });
  const tasks = [
    { id: 96, status: "doing", currentThreadId: remote.threadId },
  ] as unknown as Parameters<typeof selectRoomWork>[1];
  const seats = [lead, remote];
  expect(selectRoomWork(seats, tasks, lead).map((w) => w.seat.handle)).toEqual(["worker", "lead"]);
  expect(selectRoomWork(seats, tasks, remote)).toEqual([{ seat: remote, live: true, tasks }]);
  for (const environmentStatus of ["offline", "connecting"] as const) {
    const disconnected = { ...remote, environmentStatus };
    expect(selectRoomWork([disconnected], tasks, remote)).toEqual([
      { seat: disconnected, live: false, tasks },
    ]);
  }
  const collision = { ...lead, threadId: remote.threadId };
  expect(selectRoomWork([collision, remote], tasks, collision).every((w) => !w.tasks.length)).toBe(
    true,
  );
  expect(selectRoomWork([{ ...remote, state: "idle" }], [], remote)).toEqual([]);
});

it("deduplicates unconfirmed delivery handles from ProjectRoomPostMessageResult", () => {
  expect(extractUnconfirmedHandles(undefined)).toEqual([]);
  expect(
    extractUnconfirmedHandles({ unconfirmedHandles: ["remote-b", " ", "remote-b", "remote-c"] }),
  ).toEqual(["remote-b", "remote-c"]);
});

it("orders nested subagents safely and skips cycles without dropping entries", () => {
  const ordered = orderSubagentsTree([
    {
      id: "grandchild",
      parentId: "child",
      title: "Grandchild",
      role: "app_owned",
      status: "running",
      stepSummary: null,
      startedAt: null,
      threadId: ThreadId.make("t_gc"),
      environmentId: EnvironmentId.make("env_1"),
      waitingForOwner: false,
      isRemote: false,
    },
    {
      id: "root",
      parentId: null,
      title: "Root",
      role: "app_owned",
      status: "running",
      stepSummary: "Inspecting",
      startedAt: NOW,
      threadId: ThreadId.make("t_root"),
      environmentId: EnvironmentId.make("env_1"),
      waitingForOwner: false,
      isRemote: false,
    },
    {
      id: "child",
      parentId: "root",
      title: "Child",
      role: "provider_native",
      status: "waiting",
      stepSummary: "Needs approval",
      startedAt: NOW,
      threadId: null,
      environmentId: EnvironmentId.make("env_1"),
      waitingForOwner: true,
      requestKind: "approval",
      isRemote: false,
    },
    {
      id: "cycle-a",
      parentId: "cycle-b",
      title: "Cycle A",
      role: "command",
      status: "running",
      stepSummary: null,
      startedAt: null,
      threadId: null,
      environmentId: EnvironmentId.make("env_1"),
      waitingForOwner: false,
      isRemote: false,
    },
    {
      id: "cycle-b",
      parentId: "cycle-a",
      title: "Cycle B",
      role: "command",
      status: "running",
      stepSummary: null,
      startedAt: null,
      threadId: null,
      environmentId: EnvironmentId.make("env_1"),
      waitingForOwner: false,
      isRemote: false,
    },
  ]);

  expect(ordered.map((node) => [node.subagent.id, node.depth])).toEqual([
    ["root", 0],
    ["child", 1],
    ["grandchild", 2],
    ["cycle-a", 0],
    ["cycle-b", 1],
  ]);
});

it("treats waitingOnChildren and activeSubagentCount as live seat activity", () => {
  const lead = makeSeat({
    seatId: RoomSeatId.make("lead"),
    handle: RoomHandle.make("lead"),
    role: "lead",
    state: "idle",
    waitingOnChildren: true,
    activeSubagentCount: 2,
  });
  const idle = makeSeat({
    seatId: RoomSeatId.make("idle"),
    handle: RoomHandle.make("idle"),
    state: "idle",
  });
  expect(isRoomSeatActive(lead)).toBe(true);
  expect(isRoomSeatActive(idle)).toBe(false);
  const activity = selectRoomLiveActivity([lead, idle]);
  expect(activity.active.map((s) => s.handle)).toEqual(["lead"]);
  expect(activity.waitingOnChildren.map((s) => s.handle)).toEqual(["lead"]);
  expect(activity.activeSubagentCount).toBe(2);
});

it("exposes lead streaming reply only before a matching room entry is published and recognizes milestones", () => {
  const lead = makeSeat({
    seatId: RoomSeatId.make("lead"),
    handle: RoomHandle.make("lead"),
    role: "lead",
    state: "working",
    activeRunId: "run:stream" as never,
  });
  const streamingMsg = {
    id: "msg:1" as never,
    threadId: lead.threadId,
    runId: "run:stream" as never,
    role: "assistant" as const,
    streaming: true,
    text: "Working on it...",
  };
  expect(selectRoomStreamingReply(lead, lead.environmentId, [streamingMsg], [])?.text).toBe(
    "Working on it...",
  );

  const postedEntry: ProjectRoomEntry = {
    seq: 1,
    id: RoomEntryId.make("room-milestone:1"),
    roomId: RoomId.make("room_1"),
    kind: "system",
    fromSeatId: lead.seatId,
    fromHandle: "lead",
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room",
    sourceThreadId: lead.threadId,
    sourceRunId: "run:stream" as never,
    runStatus: null,
    text: "Dispatched subagent",
    createdAt: NOW,
  };
  expect(isRoomMilestone(postedEntry)).toBe(true);
  expect(
    selectRoomStreamingReply(lead, lead.environmentId, [streamingMsg], [postedEntry])?.text,
  ).toBe("Working on it...");

  const finalSummary: ProjectRoomEntry = {
    ...postedEntry,
    seq: 2,
    id: RoomEntryId.make("summary:1"),
    kind: "turn_summary",
    runStatus: "completed",
    text: "Done",
  };
  expect(
    selectRoomStreamingReply(lead, lead.environmentId, [streamingMsg], [finalSummary]),
  ).toBeUndefined();
  expect(
    dedupeRoomEntriesBySourceRunId([
      finalSummary,
      { ...finalSummary, seq: 3, id: RoomEntryId.make("post:1"), kind: "agent_post" },
    ]).map((e) => e.kind),
  ).toEqual(["agent_post"]);
});
