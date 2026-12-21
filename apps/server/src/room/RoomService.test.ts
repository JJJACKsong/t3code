import * as NodeSqlite from "node:sqlite";

import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  ROOM_DELTA_MAX_CHARS,
  ROOM_DELTA_MAX_ITEMS,
  RoomHandle,
  RunId,
  ThreadId,
  type OrchestrationV2TurnItem,
  type ProjectRoomEntry,
  type RoomSeatId,
} from "@t3tools/contracts";
import {
  backgroundWorkHoldsCompletion,
  derivePendingBackgroundWork,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import {
  buildCompactRoomDelta,
  formatTurnCompleteSummary,
  visibleDeltaEntriesForSeat,
} from "./RoomDeltaBuilder.ts";
import { makeRoomStoreFromDatabase } from "./RoomStore.ts";
import { appendRoomDeltaForProviderTurn } from "./RoomTurnContext.ts";

const NOW = IsoDateTime.make("2026-12-21T16:00:00.000Z");
const ENV_ID = EnvironmentId.make("env:local");
const REPO_A = ProjectId.make("proj:repo-a");
const REPO_B = ProjectId.make("proj:repo-b");

function makeTestStore() {
  const db = new NodeSqlite.DatabaseSync(":memory:");
  let seq = 0;
  const store = makeRoomStoreFromDatabase(db, {
    uuidV4: Effect.sync(() => `test-${++seq}`),
  });
  return { db, store };
}

it.effect("supports cross-repo seats and multiple distinct role handles in the same repo", () =>
  Effect.gen(function* () {
    const { db, store } = makeTestStore();
    try {
      const { room, lead } = yield* store.createRoomWithLead({
        projectId: REPO_A,
        title: "Film Room",
        whiteboard: "",
        rules: "Keep lead undisturbed.",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        leadSeat: {
          handle: RoomHandle.make("lead"),
          name: "群主",
          responsibility: "统筹推进",
          environmentId: ENV_ID,
          threadId: ThreadId.make("thread:lead"),
          letCook: true,
        },
        now: NOW,
      });

      const seat1 = yield* store.addSeat({
        roomId: room.id,
        handle: RoomHandle.make("导演"),
        name: "导演",
        responsibility: "把控叙事节奏",
        role: "seat",
        targetProjectId: REPO_A,
        environmentId: ENV_ID,
        threadId: ThreadId.make("thread:director"),
        workspaceMode: "read_only",
        letCook: false,
        lastSeenSeq: 0,
        now: NOW,
      });

      const seat2 = yield* store.addSeat({
        roomId: room.id,
        handle: RoomHandle.make("美术指导"),
        name: "美术指导",
        responsibility: "把控视觉统一",
        role: "seat",
        targetProjectId: REPO_A,
        environmentId: ENV_ID,
        threadId: ThreadId.make("thread:art"),
        workspaceMode: "worktree",
        letCook: false,
        lastSeenSeq: 0,
        now: NOW,
      });

      const seat3 = yield* store.addSeat({
        roomId: room.id,
        handle: RoomHandle.make("后端顾问"),
        name: "后端顾问",
        responsibility: "审查跨仓接口",
        role: "seat",
        targetProjectId: REPO_B,
        environmentId: ENV_ID,
        threadId: ThreadId.make("thread:backend"),
        workspaceMode: "read_only",
        letCook: false,
        lastSeenSeq: 0,
        now: NOW,
      });

      expect(lead.letCook).toBe(true);
      expect(seat1.seat.targetProjectId).toBe(REPO_A);
      expect(seat2.seat.targetProjectId).toBe(REPO_A);
      expect(seat3.seat.targetProjectId).toBe(REPO_B);
      expect(seat2.seat.workspaceMode).toBe("worktree");
      expect(seat3.directoryVersion).toBe(4);

      const seats = yield* store.listSeats(room.id);
      expect(seats.map((s) => s.handle)).toEqual(["lead", "导演", "美术指导", "后端顾问"]);

      // Duplicate handle in same room is rejected.
      const dup = yield* Effect.exit(
        store.addSeat({
          roomId: room.id,
          handle: RoomHandle.make("导演"),
          name: "导演2",
          responsibility: "dup",
          role: "seat",
          targetProjectId: REPO_B,
          environmentId: ENV_ID,
          threadId: ThreadId.make("thread:dup"),
          workspaceMode: "read_only",
          letCook: false,
          lastSeenSeq: 0,
          now: NOW,
        }),
      );
      expect(Exit.isFailure(dup)).toBe(true);

      // Lead sees non-lead guard as null; non-lead seats are identified for TaskBoard write blocking.
      expect(yield* store.findActiveNonLeadSeat(ThreadId.make("thread:lead"))).toBeNull();
      const guard = yield* store.findActiveNonLeadSeat(ThreadId.make("thread:director"));
      expect(guard?.seat.handle).toBe("导演");
      expect(guard?.leadHandle).toBe("lead");
    } finally {
      db.close();
    }
  }),
);

it.effect("keeps Owner read cursor independent from lead cursor on wake", () =>
  Effect.gen(function* () {
    const { db, store } = makeTestStore();
    try {
      const { room, lead } = yield* store.createRoomWithLead({
        projectId: REPO_A,
        title: "Cursor Room",
        whiteboard: "",
        rules: "",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        leadSeat: {
          handle: RoomHandle.make("lead"),
          name: "Lead",
          responsibility: "Lead",
          environmentId: ENV_ID,
          threadId: ThreadId.make("thread:lead"),
          letCook: true,
        },
        now: NOW,
      });

      const { seat: advisor } = yield* store.addSeat({
        roomId: room.id,
        handle: RoomHandle.make("reviewer"),
        name: "Reviewer",
        responsibility: "Review",
        role: "seat",
        targetProjectId: REPO_A,
        environmentId: ENV_ID,
        threadId: ThreadId.make("thread:reviewer"),
        workspaceMode: "read_only",
        letCook: false,
        lastSeenSeq: 0,
        now: NOW,
      });

      const summary = yield* store.appendTurnSummaryOnce({
        roomId: room.id,
        fromSeatId: advisor.seatId,
        fromHandle: advisor.handle,
        toHandles: [],
        wokenHandles: [],
        visibility: "room",
        sourceThreadId: advisor.threadId,
        sourceRunId: RunId.make("run:1"),
        runStatus: "completed",
        text: "本轮完成：发现一个边界条件遗漏。",
        now: NOW,
      });
      expect(summary).not.toBeNull();

      // Owner reads the summary card first.
      const updatedRoom = yield* store.markOwnerRead({
        roomId: room.id,
        seq: summary!.seq,
        now: NOW,
      });
      expect(updatedRoom.ownerLastReadSeq).toBe(summary!.seq);

      // Lead's cursor MUST remain 0 so lead still receives the finding on its next wake!
      const seatsAfterOwnerRead = yield* store.listSeats(room.id);
      const leadAfterOwnerRead = seatsAfterOwnerRead.find((s) => s.seatId === lead.seatId)!;
      expect(leadAfterOwnerRead.lastSeenSeq).toBe(0);

      const injected = yield* appendRoomDeltaForProviderTurn({
        roomStore: store,
        threadId: lead.threadId,
        text: "继续实现",
      });
      expect(injected).toContain("<t3_room_delta ");
      expect(injected).toContain("发现一个边界条件遗漏");
      expect(injected).toContain("继续实现");

      // Second wake with no new entries or roster changes MUST inject 0 bytes.
      const secondWake = yield* appendRoomDeltaForProviderTurn({
        roomStore: store,
        threadId: lead.threadId,
        text: "下一句",
      });
      expect(secondWake).toBe("下一句");
    } finally {
      db.close();
    }
  }),
);

it.effect("enforces delta hard budget, private visibility, and turn_summary idempotency", () =>
  Effect.gen(function* () {
    const { db, store } = makeTestStore();
    try {
      const { room } = yield* store.createRoomWithLead({
        projectId: REPO_A,
        title: "Budget Room",
        whiteboard: "",
        rules: "",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        leadSeat: {
          handle: RoomHandle.make("lead"),
          name: "Lead",
          responsibility: "",
          environmentId: ENV_ID,
          threadId: ThreadId.make("thread:lead"),
          letCook: true,
        },
        now: NOW,
      });

      const { seat: seatA } = yield* store.addSeat({
        roomId: room.id,
        handle: RoomHandle.make("seat-a"),
        name: "A",
        responsibility: "",
        role: "seat",
        targetProjectId: REPO_A,
        environmentId: ENV_ID,
        threadId: ThreadId.make("thread:a"),
        workspaceMode: "read_only",
        letCook: false,
        lastSeenSeq: 0,
        now: NOW,
      });

      // Duplicate turn summary for same (roomId, threadId, runId) must be ignored.
      const first = yield* store.appendTurnSummaryOnce({
        roomId: room.id,
        fromSeatId: seatA.seatId,
        fromHandle: seatA.handle,
        toHandles: [],
        wokenHandles: [],
        visibility: "room",
        sourceThreadId: seatA.threadId,
        sourceRunId: RunId.make("run:dup"),
        runStatus: "completed",
        text: "本轮完成：一次写入",
        now: NOW,
      });
      const second = yield* store.appendTurnSummaryOnce({
        roomId: room.id,
        fromSeatId: seatA.seatId,
        fromHandle: seatA.handle,
        toHandles: [],
        wokenHandles: [],
        visibility: "room",
        sourceThreadId: seatA.threadId,
        sourceRunId: RunId.make("run:dup"),
        runStatus: "completed",
        text: "本轮完成：重复写入应被丢弃",
        now: NOW,
      });
      expect(first).not.toBeNull();
      expect(second).toBeNull();

      // Private entries for another seat must never leak.
      const entries: ProjectRoomEntry[] = Array.from({ length: 12 }, (_, idx) => ({
        seq: idx + 1,
        id: `rent_${idx + 1}` as ProjectRoomEntry["id"],
        roomId: room.id,
        kind: "agent_post",
        fromSeatId: `seat_other` as RoomSeatId,
        fromHandle: "other",
        toHandles: idx === 0 ? ["someone-else"] : [],
        wokenHandles: [],
        proposedWakeHandles: [],
        proposalApprovedAt: null,
        visibility: idx === 0 ? "private" : "room",
        sourceThreadId: null,
        sourceRunId: null,
        runStatus: null,
        text: `第 ${idx + 1} 条长消息内容 `.repeat(10),
        createdAt: NOW,
      }));

      const visible = visibleDeltaEntriesForSeat({
        entries,
        seat: { seatId: seatA.seatId, handle: seatA.handle },
        afterSeq: 0,
      });
      expect(visible.length).toBe(11);

      const delta = buildCompactRoomDelta({
        room: { ...room, directoryVersion: 1 },
        seat: {
          handle: seatA.handle,
          name: seatA.name,
          role: seatA.role,
          responsibility: "",
          lastSeenSeq: 0,
          directoryVersionSeen: 1,
        },
        seats: [],
        unreadEntries: visible,
      });
      expect(delta).not.toBeNull();
      expect(delta!.length).toBeLessThanOrEqual(ROOM_DELTA_MAX_CHARS);
      const renderedLines = delta!.split("\n").filter((l) => l.startsWith("#"));
      expect(renderedLines.length).toBeLessThanOrEqual(ROOM_DELTA_MAX_ITEMS);
      expect(delta!).toContain("t3_room_read");
    } finally {
      db.close();
    }
  }),
);

it("formats turn-complete cards accurately and respects pending background work gate", () => {
  const emptyCard = formatTurnCompleteSummary({ status: "completed", turnItems: [] });
  expect(emptyCard).toBe("本轮结束，未返回文字");

  const assistantItem = {
    type: "assistant_message",
    text: "已核验边界条件，暂无阻断问题。",
  } as unknown as OrchestrationV2TurnItem;
  const doneCard = formatTurnCompleteSummary({ status: "completed", turnItems: [assistantItem] });
  expect(doneCard).toContain("本轮完成");
  expect(doneCard).toContain("已核验边界条件");

  const pending = derivePendingBackgroundWork({
    latestRun: { id: RunId.make("run:bg"), ordinal: 1, status: "completed" },
    providerThreads: [
      {
        id: "pt:1" as never,
        pendingBackgroundTasks: [{ taskId: "bg-1", kind: "background_task" }],
      },
    ],
    turnItems: [],
    hasActiveRun: false,
  });
  expect(backgroundWorkHoldsCompletion(pending)).toBe(true);
});

it.effect("archives and restores room without deleting seats", () =>
  Effect.gen(function* () {
    const { db, store } = makeTestStore();
    try {
      const { room } = yield* store.createRoomWithLead({
        projectId: REPO_A,
        title: "Archive Room",
        whiteboard: "",
        rules: "",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        leadSeat: {
          handle: RoomHandle.make("lead"),
          name: "Lead",
          responsibility: "",
          environmentId: ENV_ID,
          threadId: ThreadId.make("thread:lead"),
          letCook: true,
        },
        now: NOW,
      });

      const { seat } = yield* store.addSeat({
        roomId: room.id,
        handle: RoomHandle.make("scout"),
        name: "Scout",
        responsibility: "",
        role: "seat",
        targetProjectId: REPO_B,
        environmentId: ENV_ID,
        threadId: ThreadId.make("thread:scout"),
        workspaceMode: "worktree",
        letCook: false,
        lastSeenSeq: 0,
        now: NOW,
      });

      const archived = yield* store.updateRoom({ roomId: room.id, archivedAt: NOW, now: NOW });
      expect(archived.archivedAt).toBe(NOW);
      // Active lookups exclude archived rooms (so TaskBoard guard releases non-lead seats).
      expect(yield* store.findActiveSeatByThread(seat.threadId)).toBeNull();
      expect(yield* store.findActiveNonLeadSeat(seat.threadId)).toBeNull();

      // Seats remain intact for restore.
      const restored = yield* store.updateRoom({ roomId: room.id, archivedAt: null, now: NOW });
      expect(restored.archivedAt).toBeNull();
      expect((yield* store.listSeats(room.id)).length).toBe(2);
      expect(yield* store.findActiveSeatByThread(seat.threadId)).not.toBeNull();
    } finally {
      db.close();
    }
  }),
);
