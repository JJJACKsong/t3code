import { roomAttachmentFailure } from "@t3tools/client-runtime/room-inbox";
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
  resolveRoomDirectSendTarget,
  selectFailedSeats,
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

it("explains that a workspace conflict kept the unsent draft", () => {
  expect(
    roomAttachmentFailure(new Error("Workspace busy. Retry when the other seat finishes.")),
  ).toBe(
    "Another seat is using the workspace. Your message was not sent. Your draft was kept. Try again later.",
  );
});
