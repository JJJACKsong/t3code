import { roomAttachmentFailure } from "@t3tools/client-runtime/room-inbox";
import { seatStatus, childTarget } from "./roomActivity";
import { mSource, msg as roomMsg } from "gt-react-native";
import {
  projectRoomTimeline,
  createRoomLinkCardsSelector,
  roomLinkThreadIds,
  roomEntryTarget,
  roomRequestSeat,
} from "@t3tools/client-runtime/room-inbox";
import { EnvironmentId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomEntry,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import {
  buildMobileRoomPillModel,
  countOwnerUnreadSummaries,
  formatWatermarkBadge,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
} from "./roomInboxModel";

const ENV_LOCAL = EnvironmentId.make("env:local");
const ENV_REMOTE = EnvironmentId.make("env:mac-mini");
const ROOM_ID = RoomId.make("room:1");
const PROJ_A = ProjectId.make("proj:a");
const NOW = IsoDateTime.make("2026-12-22T01:00:00.000Z");

function seat(overrides: Partial<ProjectRoomSeatView>): ProjectRoomSeatView {
  return {
    seatId: RoomSeatId.make("seat:lead"),
    roomId: ROOM_ID,
    handle: RoomHandle.make("lead"),
    name: "lead",
    responsibility: "coord",
    role: "lead",
    targetProjectId: PROJ_A,
    environmentId: ENV_LOCAL,
    threadId: ThreadId.make("thread:lead"),
    workspaceMode: "worktree",
    letCook: true,
    lastSeenSeq: 0,
    directoryVersionSeen: 1,
    createdAt: NOW,
    threadTitle: "Lead",
    projectTitle: "repo-a",
    modelSelection: null,
    state: "idle",
    activeRunSummary: null,
    unreadCount: 0,
    worktreePath: null,
    branch: "main",
    latestTurnSummary: null,
    pendingRequestCount: 0,
    ...overrides,
  };
}

function entry(seq: number, kind: ProjectRoomEntry["kind"], text: string): ProjectRoomEntry {
  return {
    seq,
    id: RoomEntryId.make(`entry:${seq}`),
    roomId: ROOM_ID,
    kind,
    fromSeatId: null,
    fromHandle: "director",
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room",
    sourceThreadId: ThreadId.make("thread:director"),
    sourceRunId: null,
    runStatus: null,
    text,
    createdAt: NOW,
  };
}

describe("mobile roomInboxModel", () => {
  it("prioritizes waiting_owner and error seats and formats watermark badges", () => {
    const sLead = seat({ state: "cooking" });
    const sErr = seat({
      seatId: RoomSeatId.make("seat:err"),
      handle: RoomHandle.make("err"),
      name: "err",
      role: "seat",
      threadId: ThreadId.make("thread:err"),
      state: "error",
    });
    const sWait = seat({
      seatId: RoomSeatId.make("seat:wait"),
      handle: RoomHandle.make("wait"),
      name: "wait",
      role: "seat",
      threadId: ThreadId.make("thread:wait"),
      state: "waiting_owner",
    });
    expect(sortRoomSeatsByPriority([sLead, sErr, sWait]).map((s) => s.handle)).toEqual([
      "wait",
      "err",
      "lead",
    ]);
    expect(
      formatWatermarkBadge({
        usedTokens: 80_000,
        maxTokens: 100_000,
        ratio: 0.8,
        level: "warn",
        contextGeneration: 2,
      }),
    ).toBe("80% · G2");
    expect(formatWatermarkBadge(undefined)).toBeNull();
  });

  it("includes watermark alerts in mobile summary cards and unread counts", () => {
    const entries = [
      entry(1, "system", "created"),
      entry(2, "turn_summary", "done"),
      entry(3, "watermark", "context 78%"),
    ];
    const cards = selectTurnSummaryCards(entries, 10);
    expect(cards.map((e) => e.seq)).toEqual([3, 2]);
    expect(countOwnerUnreadSummaries(cards, 2)).toBe(1);
    expect(countOwnerUnreadSummaries(cards, 3)).toBe(0);
  });

  it("builds pill model for active and archived rooms", () => {
    const remoteSeat = seat({
      seatId: RoomSeatId.make("seat:remote"),
      handle: RoomHandle.make("worker"),
      name: "worker",
      role: "seat",
      environmentId: ENV_REMOTE,
      threadId: ThreadId.make("thread:remote"),
      isRemote: true,
      environmentLabel: "mac-mini",
      environmentStatus: "offline",
    });
    const leadSeat = seat({});
    const snapshot: ProjectRoomSnapshot = {
      room: {
        id: ROOM_ID,
        projectId: PROJ_A,
        title: "Demo",
        leadSeatId: leadSeat.seatId,
        leadThreadId: leadSeat.threadId,
        directoryVersion: 1,
        ownerLastReadSeq: 0,
        whiteboard: "",
        rules: "",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        hopsUsedSinceHuman: 0,
        createdAt: NOW,
        updatedAt: NOW,
        archivedAt: null,
      },
      seats: [leadSeat, remoteSeat],
      entries: [entry(2, "turn_summary", "done")],
      pendingRequests: [],
      latestSeq: 2,
      ownerUnreadCount: 1,
      leadUnreadCount: 0,
    };
    expect(buildMobileRoomPillModel({ detail: snapshot, archivedRoom: null })).toEqual({
      visible: true,
      isArchived: false,
      seatCount: 2,
      unreadCount: 1,
      pendingCount: 0,
      hasAttention: false,
    });
    expect(
      buildMobileRoomPillModel({
        detail: null,
        archivedRoom: {
          room: { ...snapshot.room, archivedAt: NOW },
          seatCount: 2,
          workingCount: 0,
          attentionCount: 0,
          ownerUnreadCount: 0,
          latestSeq: 2,
          leadThreadId: leadSeat.threadId,
          seatThreadIds: [leadSeat.threadId, remoteSeat.threadId],
        },
      }),
    ).toEqual({
      visible: true,
      isArchived: true,
      seatCount: 2,
      unreadCount: 0,
      pendingCount: 0,
      hasAttention: false,
    });
  });
});

it("opens summaries only on a uniquely identified machine", () => {
  const local = seat({});
  const remote = seat({ seatId: RoomSeatId.make("other"), environmentId: ENV_REMOTE });
  const summary = { ...entry(1, "turn_summary", "test"), sourceThreadId: local.threadId };
  expect(roomEntryTarget(summary, [local, remote])).toBeUndefined();
  expect(roomEntryTarget({ ...summary, sourceEnvironmentId: ENV_REMOTE }, [local, remote])).toBe(
    remote,
  );
  expect(roomEntryTarget({ ...summary, sourceEnvironmentId: ENV_REMOTE }, [local])).toBeUndefined();
});

it("refuses a room approval when only its thread id or seat id matches", () => {
  const local = seat({});
  const remote = seat({ environmentId: ENV_REMOTE, seatId: RoomSeatId.make("remote") });
  const request = { ...remote, kind: "approval" as const, requestId: "req", title: "Run?" };
  expect(roomRequestSeat(request, [local, remote])).toBe(remote);
  expect(
    roomRequestSeat({ ...request, environmentId: ENV_LOCAL }, [local, remote]),
  ).toBeUndefined();
  expect(
    roomRequestSeat({ ...request, threadId: ThreadId.make("different") }, [remote]),
  ).toBeUndefined();
});

it("distinguishes attachment failure reasons without parsing server text", () => {
  const failure = (attachmentFailure: string) =>
    roomAttachmentFailure({ attachmentFailure, message: "not found" });
  expect(failure("accepted")).toEqual(
    roomMsg("Message accepted. Retry this draft to refresh room history."),
  );
  expect(failure("permission")).toEqual(roomMsg("Check your permission to send to this thread."));
  expect(failure("thread_missing")).toEqual(roomMsg("Thread not found. Choose another recipient."));
  expect(failure("rejected")).toEqual(
    roomMsg("Message rejected. Check the recipient and edit the message before sending again."),
  );
  expect(failure("thread_archived")).toEqual(
    roomMsg("Archived threads can't receive messages. Unarchive the thread to send this."),
  );
  expect(failure("unconfirmed")).toEqual(
    roomMsg("Delivery unconfirmed. Check the other thread before retrying."),
  );
  expect(failure("pairing_changed")).toEqual(
    roomMsg(
      "Pairing changed. Check the other thread first. If the message is missing, edit this draft and send it as a new message.",
    ),
  );
  expect(failure("pair_again")).toEqual(roomMsg("Check the target machine and pair it again."));
  expect(failure("links_disabled")).toEqual(
    roomMsg("Linked environments are disabled. Check settings on both machines."),
  );
  expect(failure("link_settings")).toEqual(
    roomMsg("Check the linked environment settings and try again."),
  );
  expect(failure("offline")).toEqual(
    roomMsg("The other machine is offline. Try again when it reconnects."),
  );
  expect(failure("upgrade")).toEqual(
    roomMsg("Update T3 Code on the other machine before sending attachments."),
  );
  expect(failure("paused")).toEqual(roomMsg("Room paused. Message not sent."));
  expect(failure("archived")).toEqual(roomMsg("Room archived. Restore it before sending."));
  expect(failure("removed")).toEqual(roomMsg("Seat removed. Choose another recipient."));
  expect(failure("changed")).toEqual(
    roomMsg("Seat conversation changed. Check the recipient before retrying."),
  );
  expect(failure("missing")).toEqual(roomMsg("Attachment unavailable. Choose the file again."));
});

it("routes remote member cards to the host board and the exact remote PR", () => {
  const id = ThreadId.make("remote-author");
  const author = seat({
    seatId: RoomSeatId.make("remote"),
    threadId: id,
    environmentId: ENV_REMOTE,
  });
  const items = projectRoomTimeline(
    [1, 2].map((seq) => ({
      ...entry(seq, "agent_post", "Update"),
      sourceThreadId: id,
      fromSeatId: author.seatId,
    })),
  );
  const task = {
    id: 1,
    status: "doing" as const,
    title: "Layout",
    currentThreadId: id,
    closedThreadId: "",
  };
  const link = {
    host: "github.com",
    repository: "org/editor",
    number: 3,
    url: "https://github.com/org/editor/pull/3",
    source: "agent" as const,
    linkedAt: NOW,
    stack: null,
    snapshot: {
      state: "open" as const,
      title: "Layout",
      headBranch: "fix",
      baseBranch: "main",
      isDraft: false,
      updatedAt: NOW,
      syncedAt: NOW,
      checksState: "pending" as const,
    },
  };
  const remote = { id, environmentId: ENV_REMOTE, projectId: PROJ_A, pullRequests: [link] };
  const local = { ...remote, environmentId: ENV_LOCAL, pullRequests: [{ ...link, number: 4 }] };
  expect(roomLinkThreadIds(items)).toEqual([id]);
  const roomLinkCards = createRoomLinkCardsSelector();
  const cards = roomLinkCards(ENV_LOCAL, items, [author], [remote], [task], String);
  const unrelated = { ...local, id: ThreadId.make("unrelated") };
  expect(
    roomLinkCards(ENV_LOCAL, items, [author], [remote, unrelated], [{ ...task }], String),
  ).toBe(cards);
  expect([...cards.keys()]).toEqual([2]);
  expect(cards.get(2)?.map((c) => c.target)).toEqual([
    { environmentId: ENV_LOCAL, taskId: 1 },
    {
      environmentId: ENV_REMOTE,
      projectId: PROJ_A,
      host: link.host,
      repository: link.repository,
      number: 3,
    },
  ]);
  for (const [seats, threads] of [
    [[author], [local, remote]],
    [[author, seat({ threadId: id })], [remote]],
  ] as const) {
    const collision = roomLinkCards(ENV_LOCAL, items, seats, threads, [task], String);
    expect(collision.get(2)?.map((c) => c.target)).toEqual([cards.get(2)?.[1]?.target]);
  }
  const merged = {
    ...remote,
    pullRequests: [
      {
        ...link,
        snapshot: { ...link.snapshot, state: "merged" as const, checksState: "passing" as const },
      },
    ],
  };
  expect(
    roomLinkCards(ENV_LOCAL, items, [author], [merged], [], String)
      .get(2)
      ?.map((c) => c.status),
  ).toEqual(["Merged · Checks passing"]);
});

it("keeps approvals, queueing and delegated waits distinct even while the lead is cooking", () => {
  const lead = seat({ state: "cooking" });
  const waiting = { ...lead, waitingOnChildren: true, activeSubagentCount: 2 };
  expect(mSource(seatStatus(lead))).toBe("Running");
  expect(mSource(seatStatus(seat({})))).toBe("Idle");
  expect(mSource(seatStatus({ ...lead, activeStepSummary: "排队中" }))).toBe("Queued");
  expect(mSource(seatStatus(waiting))).toBe("Waiting for 2 subagents");
  expect(mSource(seatStatus(waiting, false, "approval"))).toBe("Awaiting approval");
  expect(mSource(seatStatus(waiting, false, "user_input"))).toBe("Waiting for you");
  expect(
    childTarget(waiting, {
      id: "command",
      title: "build",
      role: "command",
      status: "running",
      startedAt: null,
      parentId: null,
      stepSummary: null,
      threadId: null,
      environmentId: ENV_REMOTE,
      isRemote: true,
      waitingForOwner: false,
    }),
  ).toBe(waiting);
});

it("shows unconfirmed delivery separately from a failed attachment in mobile room history", () => {
  expect(
    projectRoomTimeline([
      {
        ...entry(1, "owner_message", ""),
        failedHandles: ["writer"],
        failures: [{ handle: "writer", message: "offline", names: ["draft.pdf"] }],
      },
      { ...entry(2, "owner_message", "later"), unconfirmedHandles: ["editor"] },
    ]),
  ).toMatchObject([
    { text: "draft.pdf", failedHandles: ["writer"] },
    { unconfirmedHandles: ["editor"], failedHandles: undefined },
  ]);
});
