import * as NodeSqlite from "node:sqlite";

import { expect, it } from "@effect/vitest";
import {
  CLIENT_GUARDED_RPC_SCOPES,
  EnvironmentId,
  IsoDateTime,
  PROJECT_ROOM_WS_METHODS,
  ProjectId,
  ProjectRoomError,
  ROOM_DELTA_MAX_CHARS,
  ROOM_DELTA_MAX_ITEMS,
  ROOM_HANDOFF_CAPSULE_MAX_CHARS,
  ROOM_HANDOFF_CARD_MAX_CHARS,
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
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import { ThreadLaunchService } from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import {
  buildBoundedSeatHandoffCard,
  buildCleanDispatchPrompt,
  buildCompactRoomDelta,
  buildHandoffCapsule,
  buildHandoffCapsuleV2,
  buildHandoffCapsuleWithSeqs,
  dedupeRoomEntriesBySourceRunId,
  evaluateSeatContextLifecycle,
  formatTurnCompleteSummary,
  visibleDeltaEntriesForSeat,
} from "./RoomDeltaBuilder.ts";
import * as RoomService from "./RoomService.ts";
import { makeRoomStoreFromDatabase, RoomStore } from "./RoomStore.ts";
import {
  appendRoomDeltaForProviderTurn,
  prepareRoomDeltaForProviderTurn,
} from "./RoomTurnContext.ts";
import { makeRoomWorkflowBridge } from "./RoomWorkflowBridge.ts";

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
      expect(guard?.handle).toBe("导演");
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

it.effect("defers cursor commit until accepted delivery and selects newest 5 of 120 unread", () =>
  Effect.gen(function* () {
    const { db, store } = makeTestStore();
    try {
      const { room, lead } = yield* store.createRoomWithLead({
        projectId: REPO_A,
        title: "Backlog Room",
        whiteboard: "",
        rules: "",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        leadSeat: {
          handle: RoomHandle.make("lead"),
          name: "Lead",
          responsibility: "",
          environmentId: ENV_ID,
          threadId: ThreadId.make("thread:lead-backlog"),
          letCook: true,
        },
        now: NOW,
      });

      for (let i = 1; i <= 120; i += 1) {
        yield* store.appendEntry({
          roomId: room.id,
          kind: "agent_post",
          fromHandle: "advisor",
          toHandles: [],
          wokenHandles: [],
          visibility: "room",
          text: `msg-${i}`,
          now: NOW,
        });
      }

      // Default latest snapshot window returns entries 21..120 in ascending order.
      const latestPage = yield* store.listEntries({ roomId: room.id, latest: true, limit: 100 });
      expect(latestPage.length).toBe(100);
      expect(latestPage[0]!.text).toBe("msg-21");
      expect(latestPage[99]!.text).toBe("msg-120");

      // Prepare does NOT advance cursor (simulating refused/unsent/promptless native resume).
      const prepared = yield* prepareRoomDeltaForProviderTurn({
        roomStore: store,
        threadId: lead.threadId,
      });
      expect(prepared).not.toBeNull();
      expect(prepared!.context).toContain("msg-120");
      expect(prepared!.context).toContain("另115条未读");
      expect((yield* store.listSeats(room.id))[0]!.lastSeenSeq).toBe(0);

      // Only calling commit advances the cursor.
      yield* prepared!.commit;
      expect((yield* store.listSeats(room.id))[0]!.lastSeenSeq).toBe(120);
    } finally {
      db.close();
    }
  }),
);

it.effect("enforces one active room per thread in DB and blocks conflicting restore", () =>
  Effect.gen(function* () {
    const { db, store } = makeTestStore();
    try {
      const sharedThread = ThreadId.make("thread:shared");
      const r1 = yield* store.createRoomWithLead({
        projectId: REPO_A,
        title: "Room 1",
        whiteboard: "",
        rules: "",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        leadSeat: {
          handle: RoomHandle.make("lead"),
          name: "Lead 1",
          responsibility: "",
          environmentId: ENV_ID,
          threadId: sharedThread,
          letCook: true,
        },
        now: NOW,
      });

      const dupCreate = yield* Effect.exit(
        store.createRoomWithLead({
          projectId: REPO_A,
          title: "Room 2",
          whiteboard: "",
          rules: "",
          wakePolicy: "bench_only",
          hopBudgetPerHumanTurn: 2,
          leadSeat: {
            handle: RoomHandle.make("lead"),
            name: "Lead 2",
            responsibility: "",
            environmentId: ENV_ID,
            threadId: sharedThread,
            letCook: true,
          },
          now: NOW,
        }),
      );
      expect(Exit.isFailure(dupCreate)).toBe(true);

      // Archiving Room 1 frees the thread for Room 2.
      yield* store.updateRoom({ roomId: r1.room.id, archivedAt: NOW, now: NOW });
      const r2 = yield* store.createRoomWithLead({
        projectId: REPO_A,
        title: "Room 2",
        whiteboard: "",
        rules: "",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        leadSeat: {
          handle: RoomHandle.make("lead"),
          name: "Lead 2",
          responsibility: "",
          environmentId: ENV_ID,
          threadId: sharedThread,
          letCook: true,
        },
        now: NOW,
      });
      expect(r2.room.title).toBe("Room 2");

      // Restoring Room 1 while sharedThread is active in Room 2 MUST fail with conflict.
      const restoreConflict = yield* Effect.exit(
        store.updateRoom({ roomId: r1.room.id, archivedAt: null, now: NOW }),
      );
      expect(Exit.isFailure(restoreConflict)).toBe(true);
    } finally {
      db.close();
    }
  }),
);

it("prefers final assistant answer over concatenated intermediate messages", () => {
  const card = formatTurnCompleteSummary({
    status: "completed",
    turnItems: [
      {
        type: "assistant_message",
        text: "Checking files first...",
      } as unknown as OrchestrationV2TurnItem,
      {
        type: "assistant_message",
        text: "Final answer: all checks passed.",
      } as unknown as OrchestrationV2TurnItem,
    ],
  });
  expect(card).toContain("Final answer: all checks passed.");
  expect(card).not.toContain("Checking files first");
});

it.effect(
  "RoomService enforces wake policies, read-only permissions, honest wokenHandles, observer settlement & immediate approvals",
  () =>
    Effect.gen(function* () {
      const { db, store } = makeTestStore();
      try {
        const eventPubSub = yield* PubSub.unbounded<any>();
        const observerSubscribed = yield* Deferred.make<void>();
        let observerMilestone: { target: number; done: Deferred.Deferred<void> } | null = null;
        const wrappedStore = {
          ...store,
          setObserverSequence: (seq: number) =>
            store
              .setObserverSequence(seq)
              .pipe(
                Effect.tap(() =>
                  observerMilestone !== null && seq >= observerMilestone.target
                    ? Deferred.succeed(observerMilestone.done, undefined)
                    : Effect.void,
                ),
              ),
        };
        let eventSeq = 10;
        const sendFailures = new Set<string>();
        const sentCalls: Array<{ threadId: ThreadId; text: string }> = [];
        const launchedCalls: Array<{ runtimeMode: string; interactionMode: string }> = [];
        const threadRecords = new Map<ThreadId, any>();

        const makeThread = (id: ThreadId, runtimeMode: string, interactionMode: string) => ({
          id,
          projectId: REPO_A,
          title: String(id),
          deletedAt: null,
          delegatedFrom: null,
          lineage: { relationshipToParent: null, parentThreadId: null, rootThreadId: id },
          worktreePath: null,
          branch: null,
          runtimeMode,
          interactionMode,
          modelSelection: { instanceId: "codex", model: "gpt-5" },
          pullRequests: [],
        });

        const leadThread = ThreadId.make("thread:svc-lead");
        const advisorThread = ThreadId.make("thread:svc-advisor");
        const writerThread = ThreadId.make("thread:svc-writer");
        const preRoomRunId = RunId.make("run:lead-pre-room");
        const runBgId = RunId.make("run:bg-hold");

        threadRecords.set(leadThread, {
          thread: makeThread(leadThread, "full-access", "default"),
          runs: [
            {
              id: preRoomRunId,
              ordinal: 1,
              status: "completed",
              // Strictly before Effect TestClock epoch (1970-01-01T00:00:00.000Z).
              completedAt: DateTime.makeUnsafe("1969-12-31T23:59:59.000Z"),
            },
          ],
          providerThreads: [],
          turnItems: [
            { runId: preRoomRunId, type: "assistant_message", text: "pre-room lead reply" },
          ],
          runtimeRequests: [],
        });
        threadRecords.set(advisorThread, {
          thread: makeThread(advisorThread, "approval-required", "plan"),
          runs: [{ id: runBgId, ordinal: 1, status: "completed" }],
          providerThreads: [
            { id: "pt:adv", pendingBackgroundTasks: [{ taskId: "bg-1", kind: "background_task" }] },
          ],
          turnItems: [
            { runId: runBgId, type: "assistant_message", text: "中间分析" },
            { runId: runBgId, type: "assistant_message", text: "最终结论：已通过" },
          ],
          runtimeRequests: [],
        });
        threadRecords.set(writerThread, {
          thread: makeThread(writerThread, "full-access", "default"),
          runs: [],
          providerThreads: [],
          turnItems: [],
          runtimeRequests: [],
        });

        const testLayer = RoomService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(RoomStore, wrappedStore),
              Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
                getEnvironmentId: Effect.succeed(ENV_ID),
              } as never),
              Layer.succeed(ProjectService.ProjectService, {
                getById: (id: ProjectId) =>
                  Effect.succeedSome({
                    id,
                    title: id === REPO_A ? "Repo A" : "Repo B",
                    workspaceRoot: "/tmp/repo-a",
                  }),
              } as never),
              Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
              Layer.succeed(ThreadLaunchService, {
                launch: (input: any) => {
                  launchedCalls.push({
                    runtimeMode: input.runtimeMode,
                    interactionMode: input.interactionMode,
                  });
                  threadRecords.set(input.threadId, {
                    thread: makeThread(input.threadId, input.runtimeMode, input.interactionMode),
                    runs: [],
                    providerThreads: [],
                    turnItems: [],
                    runtimeRequests: [],
                  });
                  return Effect.succeed({ threadId: input.threadId });
                },
              } as never),
              Layer.succeed(ThreadManagement.ThreadManagementService, {
                getThreadRecords: (id: ThreadId) =>
                  Effect.succeed(
                    threadRecords.get(id) ?? {
                      thread: makeThread(id, "approval-required", "plan"),
                      runs: [],
                      providerThreads: [],
                      turnItems: [],
                      runtimeRequests: [],
                    },
                  ),
                getThreadShell: (id: ThreadId) =>
                  Effect.succeed(threadRecords.get(id)?.thread ?? null),
                sendToThread: (input: any) =>
                  sendFailures.has(input.threadId)
                    ? Effect.fail({ _tag: "ProviderOffline", message: "provider offline" })
                    : Effect.sync(() => {
                        sentCalls.push({ threadId: input.threadId, text: input.text });
                        return { delivery: "started", run: { id: `run:mock-${sentCalls.length}` } };
                      }),
                interruptThread: () => Effect.void,
              } as never),
              Layer.succeed(EventSink.EventSinkV2, {
                latestSequence: () => Effect.succeed(eventSeq),
                stream: (input?: { readonly afterSequence?: number }) =>
                  Stream.unwrap(
                    Effect.gen(function* () {
                      const sub = yield* PubSub.subscribe(eventPubSub);
                      yield* Deferred.succeed(observerSubscribed, undefined);
                      return Stream.fromSubscription(sub).pipe(
                        Stream.filter((e: any) => e.sequence > (input?.afterSequence ?? 0)),
                      );
                    }),
                  ),
              } as never),
              Layer.succeed(SecureRandom.SecureRandom, {
                uuidV4: () => Effect.sync(() => `svc-${++eventSeq}`),
              } as never),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const service = yield* RoomService.RoomService;
          yield* service.startObserver();
          yield* Deferred.await(observerSubscribed);

          // Create room with bench_only and hopBudget=1.
          const created = yield* service.createRoom({
            threadId: leadThread,
            title: "Integration Room",
            wakePolicy: "bench_only",
            hopBudgetPerHumanTurn: 1,
          });
          const roomId = created.room.id;

          // Archived lookup works after archive -> restore.
          yield* service.archiveRoom({ roomId, archived: true });
          const archivedLookup = yield* service.findForThread({ threadId: leadThread });
          expect(archivedLookup.room).toBeNull();
          expect(archivedLookup.archivedRoom?.room.id).toBe(roomId);
          yield* service.archiveRoom({ roomId, archived: false });

          // Attaching a full-access thread as read_only MUST be rejected.
          const badBind = yield* Effect.exit(
            service.addSeat({
              roomId,
              handle: RoomHandle.make("bad"),
              threadId: writerThread,
              workspaceMode: "read_only",
            }),
          );
          expect(Exit.isFailure(badBind)).toBe(true);

          // Creating a read_only seat thread MUST force approval-required + plan (never inherit lead full-access).
          yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("peer"),
            workspaceMode: "read_only",
            modelSelection: { instanceId: "codex" as any, model: "gpt-5" },
          });
          expect(launchedCalls[0]).toEqual({
            runtimeMode: "approval-required",
            interactionMode: "plan",
          });

          // Attach advisor thread (with pre-existing run completed at sequence <= join).
          yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("advisor"),
            threadId: advisorThread,
            workspaceMode: "read_only",
          });

          // Delivery failure in agentSendSeat MUST fail, release hop budget, and NOT mark woken.
          const snapBefore = yield* service.getRoom({ roomId });
          const peerSeat = snapBefore.seats.find((s) => s.handle === "peer")!;
          sendFailures.add(peerSeat.threadId);
          const failedSend = yield* Effect.exit(
            service.agentSendSeat({
              roomId,
              callerThreadId: advisorThread,
              targetHandle: "peer",
              text: "ping",
            }),
          );
          expect(Exit.isFailure(failedSend)).toBe(true);
          const afterFailRoom = yield* service.getRoom({ roomId });
          expect(afterFailRoom.room.hopsUsedSinceHuman).toBe(0);
          expect(
            afterFailRoom.entries.filter((e) => e.text === "ping" && e.wokenHandles.length > 0)
              .length,
          ).toBe(0);

          // Mid-run incoming message must NOT be swallowed by advisor's agentPost.
          sendFailures.delete(peerSeat.threadId);
          const incoming = yield* store.appendEntry({
            roomId,
            kind: "agent_post",
            fromHandle: "peer",
            toHandles: ["advisor"],
            wokenHandles: [],
            visibility: "room",
            text: "interleaved message",
            now: NOW,
          });
          yield* service.agentPost({
            roomId,
            callerThreadId: advisorThread,
            text: "advisor reply",
            wakeMode: "none",
          });
          const advisorAfter = (yield* store.listSeats(roomId)).find(
            (s) => s.handle === "advisor",
          )!;
          expect(advisorAfter.lastSeenSeq).toBeLessThan(incoming.seq);

          // Pre-join event sequence MUST NOT project historical summary.
          const preJoinSeq = (advisorAfter.joinedEventSequence ?? 0) - 1;
          yield* PubSub.publish(eventPubSub, {
            sequence: preJoinSeq,
            event: {
              type: "run.updated",
              threadId: advisorThread,
              payload: { id: runBgId, ordinal: 1, status: "completed" },
            },
          });

          // Clear background work and emit unblocking provider-thread.updated after join boundary.
          const advisorRecord = threadRecords.get(advisorThread)!;
          advisorRecord.providerThreads = [{ id: "pt:adv", pendingBackgroundTasks: [] }];
          const unblockSeq = (advisorAfter.joinedEventSequence ?? 0) + 5;
          const unblockDone = yield* Deferred.make<void>();
          observerMilestone = { target: unblockSeq, done: unblockDone };
          eventSeq = unblockSeq;
          yield* PubSub.publish(eventPubSub, {
            sequence: unblockSeq,
            event: {
              type: "provider-thread.updated",
              threadId: advisorThread,
              payload: { id: "pt:adv", pendingBackgroundTasks: [] },
            },
          });
          yield* Deferred.await(unblockDone);
          const summaries = (yield* store.listEntries({ roomId })).filter(
            (e) => e.kind === "turn_summary",
          );
          expect(summaries.length).toBe(1);
          expect(summaries[0]!.text).toContain("最终结论：已通过");
          expect(summaries[0]!.text).not.toContain("中间分析");

          // Late post-room settlement event on a thread whose last run finished BEFORE
          // the room existed MUST NOT leak that pre-room run into the inbox.
          const leadLateSeq = unblockSeq + 2;
          const leadLateDone = yield* Deferred.make<void>();
          observerMilestone = { target: leadLateSeq, done: leadLateDone };
          eventSeq = leadLateSeq;
          yield* PubSub.publish(eventPubSub, {
            sequence: leadLateSeq,
            event: {
              type: "provider-session.detached",
              threadId: leadThread,
              payload: { id: "ps:lead" },
            },
          });
          yield* Deferred.await(leadLateDone);
          const summariesAfterLeadEvent = (yield* store.listEntries({ roomId })).filter(
            (e) => e.kind === "turn_summary",
          );
          expect(summariesAfterLeadEvent.length).toBe(1);
          expect(yield* store.getObserverSequence()).toBeGreaterThanOrEqual(leadLateSeq);
        }).pipe(Effect.provide(testLayer), Effect.scoped);
      } finally {
        db.close();
      }
    }),
);

it.effect(
  "deduplicates context watermark alerts, requires delivered freshContext handoff, and guards remote seats",
  () =>
    Effect.gen(function* () {
      const { db, store } = makeTestStore();
      try {
        const REMOTE_ENV = EnvironmentId.make("env:remote-mac");
        const REMOTE_PROJ = ProjectId.make("proj:remote");
        const REMOTE_THREAD = ThreadId.make("thread:remote-worker");
        const sentCalls: Array<{
          readonly threadId: ThreadId;
          readonly freshContext?: boolean | undefined;
          readonly text: string;
        }> = [];
        const peerCalls: Array<{
          readonly environmentId: EnvironmentId;
          readonly tool: string;
          readonly limits: PeerMcpClient.PeerCallLimits;
          readonly arguments: Record<string, unknown>;
        }> = [];
        let failLocalSend = false;
        let remoteOnline = true;
        let p2Seq = 0;

        const threadRecords = new Map<string, any>();
        const makeThread = (id: ThreadId, runtimeMode: string, interactionMode: string) => ({
          id,
          projectId: REPO_A,
          title: String(id),
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
          runtimeMode,
          interactionMode,
          modelSelection: { instanceId: "codex", model: "gpt-5" },
          pullRequests: [],
          deletedAt: null,
        });

        const leadThread = ThreadId.make("thread:p2-lead");
        threadRecords.set(leadThread, {
          thread: makeThread(leadThread, "full-access", "default"),
          runs: [],
          providerThreads: [
            { id: "pt:p2-lead", contextUsage: { usedTokens: 78_000, maxTokens: 100_000 } },
          ],
          providerTurns: [],
          turnItems: [],
          runtimeRequests: [],
        });

        const fakePeerLinks = PeerLinks.PeerLinks.of({
          get: (envId: EnvironmentId) =>
            Effect.succeed(
              envId === REMOTE_ENV
                ? {
                    _tag: "Some",
                    value: {
                      environmentId: REMOTE_ENV,
                      label: "Mac mini",
                      urls: ["http://remote.test"],
                      access: "full",
                      linkedAt: DateTime.makeUnsafe("2026-12-22T00:00:00.000Z"),
                      expiresAt: DateTime.makeUnsafe("2027-12-22T00:00:00.000Z"),
                      lastReachedAt: null,
                      lastError: remoteOnline ? null : "connection refused",
                    },
                  }
                : { _tag: "None" },
            ),
          resolve: (envId: EnvironmentId) =>
            remoteOnline && envId === REMOTE_ENV
              ? Effect.succeed({
                  link: {
                    environmentId: REMOTE_ENV,
                    label: "Mac mini",
                  },
                  url: "http://remote.test",
                  token: "tok",
                  capabilities: {},
                })
              : Effect.fail(
                  new ProjectRoomError({
                    code: "orchestration_error",
                    message: "remote offline",
                  }),
                ),
        } as never);

        const fakePeerMcp = PeerMcpClient.PeerMcpClient.of({
          call: (input: any) => {
            peerCalls.push({
              environmentId: input.environmentId,
              tool: input.tool,
              limits: input.limits,
              arguments: input.arguments,
            });
            if (!remoteOnline) {
              return Effect.fail({
                _tag: "OrchestratorMcpFailure",
                code: "orchestration_error",
                message: "remote offline",
              } as never);
            }
            if (input.tool === "t3_thread_launch") {
              return Effect.succeed({
                threadId: REMOTE_THREAD,
                projectId: REMOTE_PROJ,
                modelSelection: input.arguments.modelSelection ?? {
                  instanceId: "codex",
                  model: "gpt-5",
                },
                runId: null,
                status: "idle",
              });
            }
            if (input.tool === "t3_thread_read") {
              return Effect.succeed({
                thread: {
                  threadId: REMOTE_THREAD,
                  projectId: REMOTE_PROJ,
                  title: "@worker · remote",
                  createdBy: "user",
                  creationSource: "web",
                  status: "idle",
                  latestRunId: null,
                  activeRunId: null,
                  providerInstanceId: "codex",
                  model: "gpt-5",
                  runtimeMode: "approval-required",
                  interactionMode: "plan",
                  linkedPullRequest: null,
                  titleRegeneration: null,
                  branch: "main",
                  worktreePath: null,
                  parentThreadId: null,
                  relationshipToParent: null,
                  readOnly: false,
                },
                recentRuns: [
                  {
                    runId: "run:remote-pre-join",
                    status: "completed",
                    completedAt: "1969-12-31T23:59:59.000Z",
                  },
                ],
                items: [],
                nextPosition: null,
                hasMore: false,
              });
            }
            if (input.tool === "t3_room_peer_bind") {
              return Effect.succeed({ ok: true, bound: input.arguments.action !== "unbind" });
            }
            if (input.tool === "t3_room_peer_seat_state") {
              return Effect.succeed({
                threadId: REMOTE_THREAD,
                activeProviderThreadId: "pt:remote-1",
                pendingRequests: [],
                contextUsage: null,
                completedRuns: [
                  {
                    runId: "run:remote-pre-join",
                    status: "completed",
                    completedAt: "1969-12-31T23:59:59.000Z",
                  },
                ],
                trackedRun: null,
              });
            }
            return Effect.succeed({
              threadId: REMOTE_THREAD,
              messageId: "msg:remote",
              runId: "run:remote",
              status: "running",
              delivery: "started",
            });
          },
        } as never);

        const eventPubSub = yield* PubSub.unbounded<any>();
        const testLayer = RoomService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(RoomStore, store),
              Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
                getEnvironmentId: Effect.succeed(ENV_ID),
              } as never),
              Layer.succeed(PeerLinks.PeerLinks, fakePeerLinks),
              Layer.succeed(PeerMcpClient.PeerMcpClient, fakePeerMcp),
              Layer.succeed(ProjectService.ProjectService, {
                getById: (id: ProjectId) =>
                  Effect.succeedSome({ id, title: "Repo A", workspaceRoot: "/tmp/repo-a" }),
              } as never),
              Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
              Layer.succeed(ThreadLaunchService, {
                launch: (input: any) => Effect.succeed({ threadId: input.threadId }),
              } as never),
              Layer.succeed(ThreadManagement.ThreadManagementService, {
                getThreadRecords: (id: ThreadId) => Effect.succeed(threadRecords.get(id) ?? null),
                getThreadShell: (id: ThreadId) =>
                  Effect.succeed(threadRecords.get(id)?.thread ?? null),
                sendToThread: (input: any) => {
                  sentCalls.push({
                    threadId: input.threadId,
                    freshContext: input.freshContext,
                    text: input.text,
                  });
                  if (failLocalSend) {
                    return Effect.fail(
                      new ProjectRoomError({
                        code: "orchestration_error",
                        message: "delivery rejected",
                      }),
                    );
                  }
                  const runId = RunId.make("run:local-handoff");
                  const rec = threadRecords.get(input.threadId);
                  if (rec) {
                    (rec.messages ??= []).push({ id: String(input.messageId), runId });
                    (rec.runs ??= []).push({
                      id: runId,
                      ordinal: rec.runs.length + 1,
                      status: "completed",
                      userMessageId: String(input.messageId),
                    });
                  }
                  return Effect.succeed({ delivery: "started", run: { id: runId } });
                },
                interruptThread: () => Effect.void,
              } as never),
              Layer.succeed(EventSink.EventSinkV2, {
                latestSequence: () => Effect.succeed(1),
                stream: () => Stream.fromPubSub(eventPubSub),
              } as never),
              Layer.succeed(SecureRandom.SecureRandom, {
                uuidV4: () => Effect.sync(() => `p2-${++p2Seq}`),
              } as never),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const service = yield* RoomService.RoomService;
          const created = yield* service.createRoom({
            threadId: leadThread,
            title: "Phase 2 Room",
            whiteboard: "Ship watermark, handoff, remote seats",
          });
          const roomId = created.room.id;
          const leadSeat = created.seats[0]!;

          // 1. Watermark alert deduplication per generation (warn at 78%, then urgent at 88%).
          const w1 = yield* store.recordWatermarkAlertOnce({
            roomId,
            seatId: leadSeat.seatId,
            level: "warn",
            generation: 1,
            text: "warn 78%",
            now: NOW,
          });
          const w1Dup = yield* store.recordWatermarkAlertOnce({
            roomId,
            seatId: leadSeat.seatId,
            level: "warn",
            generation: 1,
            text: "warn 78% dup",
            now: NOW,
          });
          const wUrgent = yield* store.recordWatermarkAlertOnce({
            roomId,
            seatId: leadSeat.seatId,
            level: "urgent",
            generation: 1,
            text: "urgent 88%",
            now: NOW,
          });
          const wUrgentDup = yield* store.recordWatermarkAlertOnce({
            roomId,
            seatId: leadSeat.seatId,
            level: "urgent",
            generation: 1,
            text: "urgent 88% dup",
            now: NOW,
          });
          expect(w1).not.toBeNull();
          expect(w1Dup).toBeNull();
          expect(wUrgent).not.toBeNull();
          expect(wUrgentDup).toBeNull();

          // Capsule stays strictly bounded.
          const capsule = buildHandoffCapsule({
            room: created.room,
            seat: leadSeat,
            recentEntries: created.entries,
            note: "A".repeat(3_000),
          });
          expect(capsule.length).toBeLessThanOrEqual(ROOM_HANDOFF_CAPSULE_MAX_CHARS);

          // 2. Failed handoff MUST NOT bump contextGeneration or reset alerts.
          failLocalSend = true;
          const failedHandoff = yield* Effect.exit(
            service.handoffSeat({ roomId, seatId: leadSeat.seatId, note: "try 1" }),
          );
          expect(Exit.isFailure(failedHandoff)).toBe(true);
          const afterFailSeat = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === leadSeat.seatId,
          )!;
          expect(afterFailSeat.contextGeneration).toBe(1);
          expect(afterFailSeat.watermarkWarnedGen).toBe(1);
          expect(afterFailSeat.lastSeenSeq).toBe(leadSeat.lastSeenSeq);

          // 3. Successful handoff sends freshContext: true, bumps generation, resets alerts.
          failLocalSend = false;
          const okHandoff = yield* service.handoffSeat({
            roomId,
            seatId: leadSeat.seatId,
            note: "resume cleanly",
          });
          expect(okHandoff.contextGeneration).toBe(2);
          expect(sentCalls.at(-1)?.freshContext).toBe(true);
          const afterOkSeat = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === leadSeat.seatId,
          )!;
          expect(afterOkSeat.watermarkWarnedGen).toBe(0);
          expect(afterOkSeat.watermarkUrgentGen).toBe(0);
          expect(okHandoff.entry.text).toContain("已轻装接棒");

          // After generation bump, warn can fire again once for G2.
          const wGen2 = yield* store.recordWatermarkAlertOnce({
            roomId,
            seatId: leadSeat.seatId,
            level: "warn",
            generation: 2,
            text: "warn G2",
            now: NOW,
          });
          expect(wGen2).not.toBeNull();

          // 4. Remote read_only seat launches with approval-required + plan and blocks pre-join runs.
          const withRemote = yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("worker"),
            environmentId: REMOTE_ENV,
            targetProjectId: REMOTE_PROJ,
            workspaceMode: "read_only",
          });
          const launchCall = peerCalls.find((c) => c.tool === "t3_thread_launch");
          expect(launchCall?.limits).toEqual({
            runtimeMode: "approval-required",
            interactionMode: "plan",
          });
          const remoteSeat = withRemote.seats.find((s) => s.handle === "worker")!;
          expect(remoteSeat.isRemote).toBe(true);
          expect(remoteSeat.environmentLabel).toBe("Mac mini");
          expect(remoteSeat.environmentStatus).toBe("online");
          expect(
            (yield* store.listEntries({ roomId })).filter(
              (e) => e.kind === "turn_summary" && e.sourceThreadId === REMOTE_THREAD,
            ).length,
          ).toBe(0);

          // 5. Offline remote seat fails explicitly on sendSeat and handoffSeat without advancing gen.
          remoteOnline = false;
          const offlineSend = yield* Effect.exit(
            service.sendSeat({ roomId, seatId: remoteSeat.seatId, text: "hello" }),
          );
          expect(Exit.isFailure(offlineSend)).toBe(true);
          const offlineHandoff = yield* Effect.exit(
            service.handoffSeat({ roomId, seatId: remoteSeat.seatId, note: "offline" }),
          );
          expect(Exit.isFailure(offlineHandoff)).toBe(true);
          const remoteSeatAfter = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === remoteSeat.seatId,
          )!;
          expect(remoteSeatAfter.contextGeneration).toBe(1);
        }).pipe(Effect.provide(testLayer), Effect.scoped);
      } finally {
        db.close();
      }
    }),
);

it.effect("adversarial audit regressions: P1-1..P1-8 & P2-1/P2-2/P2-4", () =>
  Effect.gen(function* () {
    const hostA = makeTestStore();
    const hostB = makeTestStore();
    try {
      const ENV_A = EnvironmentId.make("env:host-a");
      const ENV_B = EnvironmentId.make("env:host-b");
      const PROJ_A = ProjectId.make("proj:a");
      const PROJ_B = ProjectId.make("proj:b");
      const SHARED_THREAD_ID = ThreadId.make("thread:same-id");
      const LEAD_A = ThreadId.make("thread:lead-a");

      const sentLocal: Array<{ threadId: ThreadId; text: string; freshContext?: boolean }> = [];
      const peerCalls: Array<{
        tool: string;
        limits: PeerMcpClient.PeerCallLimits;
        arguments: Record<string, unknown>;
      }> = [];
      let failRemoteBind = false;
      let failRemoteRead = false;
      let failRemoteInterrupt = false;
      let blockLocalSendDeferred: Deferred.Deferred<void> | null = null;
      let localSendEnteredDeferred: Deferred.Deferred<void> | null = null;
      let localSendDelivery: "started" | "queued" = "started";
      const peerSendDelivery = "started" as "started" | "queued";
      let remoteOnline = true;
      let remoteTrackedStatus = "queued";
      let remoteReadMode: { runtimeMode: string; interactionMode: string } = {
        runtimeMode: "approval-required",
        interactionMode: "plan",
      };
      let remoteCompletedRuns: Array<{
        runId: string;
        status: "completed" | "failed" | "interrupted";
        completedAt: string | null;
      }> = [];
      let remotePendingRequests: Array<{
        requestId: string;
        kind: "approval" | "user_input";
        title: string;
      }> = [];
      let remoteContextUsage: {
        providerThreadId: string;
        turnOrdinal: number | null;
        usedTokens: number | null;
        maxTokens: number | null;
      } | null = null;
      let seq = 0;

      const threadRecords = new Map<string, any>();
      threadRecords.set(LEAD_A, {
        thread: {
          id: LEAD_A,
          projectId: PROJ_A,
          title: "Lead A",
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: LEAD_A },
          runtimeMode: "full-access",
          interactionMode: "default",
          modelSelection: { instanceId: "codex", model: "gpt-5" },
          pullRequests: [],
          deletedAt: null,
        },
        runs: [],
        providerThreads: [
          { id: "pt:g1", status: "open", contextUsage: { usedTokens: 95_000, maxTokens: 100_000 } },
        ],
        providerTurns: [
          {
            providerThreadId: "pt:g1",
            ordinal: 3,
            tokenUsage: { usedTokens: 95_000, maxTokens: 100_000 },
          },
        ],
        turnItems: [],
        runtimeRequests: [],
      });

      const fakePeerLinks = PeerLinks.PeerLinks.of({
        get: (envId: EnvironmentId) =>
          Effect.succeed(
            envId === ENV_B
              ? {
                  _tag: "Some",
                  value: {
                    environmentId: ENV_B,
                    label: "Host B",
                    urls: ["http://host-b.test"],
                    access: "full",
                    linkedAt: DateTime.makeUnsafe("2026-12-22T00:00:00.000Z"),
                    expiresAt: DateTime.makeUnsafe("2027-12-22T00:00:00.000Z"),
                    lastReachedAt: null,
                    lastError: remoteOnline ? null : "offline",
                  },
                }
              : { _tag: "None" },
          ),
        resolve: (envId: EnvironmentId) =>
          remoteOnline && envId === ENV_B
            ? Effect.succeed({
                link: { environmentId: ENV_B, label: "Host B" },
                url: "http://host-b.test",
                token: "tok",
                capabilities: {},
              })
            : Effect.fail(
                new ProjectRoomError({
                  code: "orchestration_error",
                  message: "Host B offline",
                }),
              ),
      } as never);

      const fakePeerMcp = PeerMcpClient.PeerMcpClient.of({
        call: (input: any) =>
          Effect.gen(function* () {
            peerCalls.push({
              tool: input.tool,
              limits: input.limits,
              arguments: input.arguments,
            });
            if (input.tool === "t3_room_peer_bind") {
              if (failRemoteBind) {
                return yield* new ProjectRoomError({
                  code: "orchestration_error",
                  message: "bind rejected",
                });
              }
              const action = input.arguments.action as string;
              if (action === "unbind") {
                yield* hostB.store.removeRemoteBinding({
                  environmentId: ENV_B,
                  threadId: input.arguments.threadId,
                });
                return { ok: true, bound: false };
              }
              if (action === "set_active") {
                const ok = yield* hostB.store.setRemoteBindingActive({
                  environmentId: ENV_B,
                  threadId: input.arguments.threadId,
                  isActive: input.arguments.isActive !== false,
                  now: NOW,
                });
                return { ok: true, bound: ok && input.arguments.isActive !== false };
              }
              yield* hostB.store.upsertRemoteBinding({
                environmentId: ENV_B,
                threadId: input.arguments.threadId,
                ownerEnvironmentId: input.arguments.ownerEnvironmentId,
                roomId: input.arguments.roomId,
                seatId: input.arguments.seatId,
                role: input.arguments.role,
                handle: input.arguments.handle,
                leadHandle: input.arguments.leadHandle,
                isActive: input.arguments.isActive !== false,
                now: NOW,
              });
              return { ok: true, bound: true };
            }
            if (
              failRemoteRead &&
              (input.tool === "t3_thread_read" || input.tool === "t3_room_peer_seat_state")
            ) {
              return yield* new ProjectRoomError({
                code: "orchestration_error",
                message: "read timeout",
              });
            }
            if (input.tool === "t3_thread_read") {
              return {
                thread: {
                  threadId: input.arguments.threadId,
                  projectId: PROJ_B,
                  title: "Remote B Seat",
                  createdBy: "user",
                  creationSource: "web",
                  status: "idle",
                  latestRunId: null,
                  activeRunId: null,
                  providerInstanceId: "codex",
                  model: "gpt-5",
                  runtimeMode: remoteReadMode.runtimeMode,
                  interactionMode: remoteReadMode.interactionMode,
                  linkedPullRequest: null,
                  titleRegeneration: null,
                  branch: "main",
                  worktreePath: null,
                  parentThreadId: null,
                  relationshipToParent: null,
                  readOnly: false,
                },
                recentRuns: [],
                items: [],
                nextPosition: null,
                hasMore: false,
              };
            }
            if (input.tool === "t3_room_peer_seat_state") {
              return {
                threadId: input.arguments.threadId,
                activeProviderThreadId: remoteContextUsage?.providerThreadId ?? "pt:b1",
                pendingRequests: remotePendingRequests,
                contextUsage: remoteContextUsage,
                completedRuns: remoteCompletedRuns,
                trackedRun:
                  input.arguments.trackedRunId !== undefined
                    ? {
                        runId: input.arguments.trackedRunId,
                        status: remoteTrackedStatus,
                        providerThreadId: "pt:b2",
                      }
                    : null,
              };
            }
            if (input.tool === "t3_thread_send") {
              return {
                threadId: input.arguments.threadId,
                messageId: "msg:b",
                runId: "run:b-handoff",
                status: peerSendDelivery === "queued" ? "queued" : "running",
                delivery: peerSendDelivery,
              };
            }
            if (input.tool === "t3_thread_interrupt") {
              if (failRemoteInterrupt) {
                return yield* new ProjectRoomError({
                  code: "orchestration_error",
                  message: "remote stop failed",
                });
              }
              return { interrupted: true };
            }
            return {};
          }),
      } as never);

      const eventPubSub = yield* PubSub.unbounded<any>();
      const testLayer = RoomService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(RoomStore, hostA.store),
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(ENV_A),
            } as never),
            Layer.succeed(PeerLinks.PeerLinks, fakePeerLinks),
            Layer.succeed(PeerMcpClient.PeerMcpClient, fakePeerMcp),
            Layer.succeed(ProjectService.ProjectService, {
              getById: (id: ProjectId) =>
                Effect.succeedSome({ id, title: String(id), workspaceRoot: "/tmp/repo" }),
            } as never),
            Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
            Layer.succeed(ThreadLaunchService, {
              launch: (input: any) => Effect.succeed({ threadId: input.threadId }),
            } as never),
            Layer.succeed(ThreadManagement.ThreadManagementService, {
              getThreadRecords: (id: ThreadId) => Effect.succeed(threadRecords.get(id) ?? null),
              getThreadShell: (id: ThreadId) =>
                Effect.succeed(threadRecords.get(id)?.thread ?? null),
              sendToThread: (input: any) =>
                Effect.gen(function* () {
                  if (localSendEnteredDeferred !== null) {
                    yield* Deferred.succeed(localSendEnteredDeferred, undefined);
                  }
                  if (blockLocalSendDeferred !== null) {
                    yield* Deferred.await(blockLocalSendDeferred);
                  }
                  sentLocal.push({
                    threadId: input.threadId,
                    text: input.text,
                    freshContext: input.freshContext,
                  });
                  return { delivery: localSendDelivery, run: { id: "run:local-handoff" } };
                }),
              interruptThread: () =>
                Effect.fail(
                  new ProjectRoomError({
                    code: "orchestration_error",
                    message: "no_active_run",
                  }),
                ),
            } as never),
            Layer.succeed(EventSink.EventSinkV2, {
              latestSequence: () => Effect.succeed(1),
              stream: () => Stream.fromPubSub(eventPubSub),
            } as never),
            Layer.succeed(SecureRandom.SecureRandom, {
              uuidV4: () => Effect.sync(() => `adv-${++seq}`),
            } as never),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const service = yield* RoomService.RoomService;
        const roomSnap = yield* service.createRoom({
          threadId: LEAD_A,
          title: "Audit Room",
          wakePolicy: "assisted",
          hopBudgetPerHumanTurn: 4,
        });
        const roomId = roomSnap.room.id;
        const leadSeat = roomSnap.seats[0]!;

        // P2-2: Reject existing remote read_only thread with non-plan interactionMode.
        remoteReadMode = { runtimeMode: "approval-required", interactionMode: "default" };
        const badMode = yield* Effect.exit(
          service.addSeat({
            roomId,
            handle: RoomHandle.make("remote-bad"),
            environmentId: ENV_B,
            targetProjectId: PROJ_B,
            threadId: SHARED_THREAD_ID,
            workspaceMode: "read_only",
          }),
        );
        expect(Exit.isFailure(badMode)).toBe(true);

        // P1-1: Bind failure MUST fail-closed and reject seat entry.
        remoteReadMode = { runtimeMode: "approval-required", interactionMode: "plan" };
        failRemoteBind = true;
        const bindFail = yield* Effect.exit(
          service.addSeat({
            roomId,
            handle: RoomHandle.make("remote-b"),
            environmentId: ENV_B,
            targetProjectId: PROJ_B,
            threadId: SHARED_THREAD_ID,
            workspaceMode: "read_only",
          }),
        );
        expect(Exit.isFailure(bindFail)).toBe(true);
        expect((yield* hostA.store.listSeats(roomId)).length).toBe(1);

        // P1-1: Successful remote bind persists into Host B's rooms.sqlite and blocks TaskBoard write on Host B.
        failRemoteBind = false;
        const withB = yield* service.addSeat({
          roomId,
          handle: RoomHandle.make("remote-b"),
          environmentId: ENV_B,
          targetProjectId: PROJ_B,
          threadId: SHARED_THREAD_ID,
          workspaceMode: "read_only",
        });
        const seatB = withB.seats.find((s) => s.handle === "remote-b")!;
        const bNonLead = yield* hostB.store.findActiveNonLeadSeat(SHARED_THREAD_ID, ENV_B);
        expect(bNonLead?.isRemoteBinding).toBe(true);
        expect(bNonLead?.handle).toBe("remote-b");

        // P1-6: Same threadId on ENV_A is NOT confused with ENV_B!
        const otherRoom = yield* hostA.store.createRoomWithLead({
          projectId: PROJ_A,
          title: "Local Same ID Room",
          whiteboard: "",
          rules: "",
          wakePolicy: "bench_only",
          hopBudgetPerHumanTurn: 2,
          leadSeat: {
            handle: RoomHandle.make("lead2"),
            name: "lead2",
            responsibility: "",
            environmentId: ENV_A,
            threadId: SHARED_THREAD_ID,
            letCook: true,
          },
          now: NOW,
        });
        const foundA = yield* hostA.store.findActiveSeatByThread(SHARED_THREAD_ID, ENV_A);
        const foundB = yield* hostA.store.findActiveSeatByThread(SHARED_THREAD_ID, ENV_B);
        expect(foundA?.room.id).toBe(otherRoom.room.id);
        expect(foundB?.room.id).toBe(roomId);

        // P1-2: Remote approvals, multi-run completion backfill & watermark persist BEFORE snapshot returns.
        const futureRunAt1 = "2099-01-01T00:00:01.000Z";
        const futureRunAt2 = "2099-01-01T00:00:02.000Z";
        remotePendingRequests = [
          { requestId: "req:b-1", kind: "approval", title: "Approve remote edit" },
        ];
        remoteCompletedRuns = [
          { runId: "run:pre", status: "completed", completedAt: "1969-12-31T23:59:59.000Z" },
          { runId: "run:b-1", status: "completed", completedAt: futureRunAt1 },
          { runId: "run:b-2", status: "failed", completedAt: futureRunAt2 },
        ];
        remoteContextUsage = {
          providerThreadId: "pt:b1",
          turnOrdinal: 2,
          usedTokens: 82_000,
          maxTokens: 100_000,
        };
        const syncedSnap = yield* service.getRoom({ roomId });
        expect(syncedSnap.pendingRequests.some((r) => r.requestId === "req:b-1")).toBe(true);
        expect(
          syncedSnap.entries.filter(
            (e) => e.kind === "turn_summary" && e.sourceThreadId === SHARED_THREAD_ID,
          ).length,
        ).toBe(2);
        expect(
          syncedSnap.entries.some((e) => e.kind === "watermark" && e.fromHandle === "remote-b"),
        ).toBe(true);

        // P2-4: Remote read failure reports paused / connecting instead of pretending healthy idle.
        failRemoteRead = true;
        const readFailSnap = yield* service.getRoom({ roomId });
        const readFailSeat = readFailSnap.seats.find((s) => s.seatId === seatB.seatId)!;
        expect(readFailSeat.state).toBe("paused");
        expect(readFailSeat.activeRunSummary).toBe("远端读取失败");
        failRemoteRead = false;

        // P1-8: postUserMessage & agentPost waking remote seat route through PeerMcpClient, NOT local sendToThread.
        const localBefore = sentLocal.length;
        const peerSendsBefore = peerCalls.filter((c) => c.tool === "t3_thread_send").length;
        yield* service.postUserMessage({
          roomId,
          text: "Owner wakes remote-b",
          toHandles: ["remote-b"],
        });
        yield* service.agentPost({
          roomId,
          callerThreadId: LEAD_A,
          text: "Lead wakes remote-b",
          toHandles: ["remote-b"],
          wakeMode: "respect_policy",
        });
        expect(sentLocal.length).toBe(localBefore);
        expect(peerCalls.filter((c) => c.tool === "t3_thread_send").length).toBe(
          peerSendsBefore + 2,
        );

        // P1-7: stopRoom passes `stop: true` remotely and reports failure instead of claiming all stopped.
        failRemoteInterrupt = true;
        const stopped = yield* service.stopRoom({ roomId });
        const remoteStopCall = [...peerCalls]
          .reverse()
          .find((c) => c.tool === "t3_thread_interrupt");
        expect(remoteStopCall?.arguments.stop).toBe(true);
        expect(stopped.allStopped).toBe(false);
        expect(stopped.results?.find((r) => r.handle === "remote-b")?.outcome).toBe("failed");
        expect(stopped.results?.find((r) => r.handle === "lead")?.outcome).toBe("idle");
        expect(stopped.snapshot.entries.some((e) => e.text.includes("已停止全群运行"))).toBe(false);
        expect(stopped.snapshot.entries.some((e) => e.text.includes("部分席位停止失败"))).toBe(
          true,
        );

        // P1-1: Archive deactivates remote binding on Host B; restore re-registers it.
        yield* service.archiveRoom({ roomId, archived: true });
        expect(yield* hostB.store.findActiveNonLeadSeat(SHARED_THREAD_ID, ENV_B)).toBeNull();
        yield* service.archiveRoom({ roomId, archived: false });
        expect(
          (yield* hostB.store.findActiveNonLeadSeat(SHARED_THREAD_ID, ENV_B))?.isRemoteBinding,
        ).toBe(true);

        // P1-5 & P2-1: UTF-8 byte-bounded capsule + safe cursor never skips unread private DM.
        const dmEntry = yield* hostA.store.appendEntry({
          roomId,
          kind: "agent_post",
          fromSeatId: seatB.seatId,
          fromHandle: "remote-b",
          toHandles: ["lead"],
          wokenHandles: [],
          visibility: "private",
          text: "秘密私信".repeat(20),
          now: NOW,
        });
        const capsuleWithSeqs = buildHandoffCapsuleWithSeqs({
          room: roomSnap.room,
          seat: leadSeat,
          recentEntries: [dmEntry],
          note: "汉".repeat(1_500),
        });
        expect(Buffer.byteLength(capsuleWithSeqs.text, "utf8")).toBeLessThanOrEqual(
          ROOM_HANDOFF_CAPSULE_MAX_CHARS,
        );
        const safeIfMissingDm = yield* hostA.store.computeSafeCursorSeq({
          roomId,
          seat: leadSeat,
          deliveredSeqs: [],
          upToSeq: dmEntry.seq,
        });
        expect(safeIfMissingDm).toBeLessThan(dmEntry.seq);

        // P1-4: Concurrent handoff sends ONLY ONCE; second call fails immediately with conflict.
        localSendDelivery = "queued";
        localSendEnteredDeferred = yield* Deferred.make<void>();
        blockLocalSendDeferred = yield* Deferred.make<void>();
        const localSentBeforeHandoff = sentLocal.length;
        const h1Fiber = yield* Effect.forkChild(
          service.handoffSeat({ roomId, seatId: leadSeat.seatId, note: "one" }),
        );
        yield* Deferred.await(localSendEnteredDeferred);
        const h2 = yield* Effect.exit(
          service.handoffSeat({ roomId, seatId: leadSeat.seatId, note: "two" }),
        );
        yield* Deferred.succeed(blockLocalSendDeferred, undefined);
        const h1 = yield* Fiber.await(h1Fiber);
        expect(sentLocal.length - localSentBeforeHandoff).toBe(1);
        const okCount = [h1, h2].filter(Exit.isSuccess).length;
        const failCount = [h1, h2].filter(Exit.isFailure).length;
        expect(okCount).toBe(1);
        expect(failCount).toBe(1);
        // P1-5: `queued` handoff stays at G1 until confirmed!
        const okVal = Exit.isSuccess(h1) ? h1.value : Exit.isSuccess(h2) ? h2.value : null;
        expect(okVal?.status).toBe("queued");
        expect(okVal?.contextGeneration).toBe(1);

        // P1-3: After handoff commits on boundary (pt:g1, turn 3), old G1 95% does NOT trigger urgent on G2!
        const leadUpdated = (yield* hostA.store.listSeats(roomId)).find(
          (s) => s.seatId === leadSeat.seatId,
        )!;
        yield* hostA.store.commitSeatHandoff({
          roomId,
          seatId: leadSeat.seatId,
          expectedGeneration: 1,
          clientRequestId: leadUpdated.handoffClientRequestId ?? undefined,
          lastSeenSeq: leadSeat.lastSeenSeq,
          directoryVersionSeen: roomSnap.room.directoryVersion,
          boundaryProviderThreadId: "pt:g1",
          boundaryTurnOrdinal: 3,
          entryText: "committed G2",
          now: NOW,
        });
        const g2Snap = yield* service.getRoom({ roomId });
        const g2Lead = g2Snap.seats.find((s) => s.seatId === leadSeat.seatId)!;
        expect(g2Lead.contextWatermark?.contextGeneration).toBe(2);
        expect(g2Lead.contextWatermark?.level).toBe("ok");
        expect(g2Lead.contextWatermark?.usedTokens).toBeNull();
        expect(
          g2Snap.entries.some(
            (e) => e.kind === "watermark" && e.fromHandle === "lead" && e.text.includes("G2"),
          ),
        ).toBe(false);
      }).pipe(Effect.provide(testLayer), Effect.scoped);
    } finally {
      hostA.db.close();
      hostB.db.close();
    }
  }),
);

it.effect(
  "Phase 1: queued handoff run.id reconciliation, clean/handoff card isolation, 400K/idle lifecycle",
  () =>
    Effect.gen(function* () {
      const { db, store } = makeTestStore();
      try {
        const eventPubSub = yield* PubSub.unbounded<any>();
        const observerReady = yield* Deferred.make<void>();
        const sentCalls: Array<{
          readonly threadId: ThreadId;
          readonly commandId: string;
          readonly messageId: string;
          readonly text: string;
          readonly freshContext?: boolean | undefined;
        }> = [];
        const threadRecords = new Map<string, any>();
        let nextRunNum = 0;
        let sendDeliveryMode: "started" | "queued" = "queued";

        const makeThread = (
          id: ThreadId,
          worktreePath: string | null = null,
          runtimeMode = "full-access",
          interactionMode = "default",
        ) => ({
          id,
          projectId: REPO_A,
          title: String(id),
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
          runtimeMode,
          interactionMode,
          worktreePath,
          branch: worktreePath ? "feat/lead" : null,
          modelSelection: { instanceId: "codex", model: "gpt-5" },
          pullRequests: [],
          deletedAt: null,
        });

        const leadThread = ThreadId.make("thread:p1-lead-wt");
        threadRecords.set(leadThread, {
          thread: makeThread(leadThread, "/tmp/wt-lead"),
          runs: [],
          messages: [],
          providerThreads: [
            {
              id: "pt:lead-1",
              status: "open",
              contextUsage: { usedTokens: 10_000, maxTokens: 1_000_000 },
            },
          ],
          providerTurns: [],
          turnItems: [],
          runtimeRequests: [],
        });

        let seq = 0;
        const launchedStrategies: Array<{
          readonly threadId: ThreadId;
          readonly strategy: any;
          readonly runtimeMode: string;
          readonly interactionMode: string;
        }> = [];

        const testLayer = RoomService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(RoomStore, store),
              Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
                getEnvironmentId: Effect.succeed(ENV_ID),
              } as never),
              Layer.succeed(ProjectService.ProjectService, {
                getById: (id: ProjectId) =>
                  Effect.succeedSome({ id, title: "Repo A", workspaceRoot: "/tmp/repo-a" }),
              } as never),
              Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
              Layer.succeed(ThreadLaunchService, {
                launch: (input: any) => {
                  launchedStrategies.push({
                    threadId: input.threadId,
                    strategy: input.workspaceStrategy,
                    runtimeMode: input.runtimeMode,
                    interactionMode: input.interactionMode,
                  });
                  threadRecords.set(input.threadId, {
                    thread: makeThread(
                      input.threadId,
                      input.workspaceStrategy?.type === "worktree" ? "/tmp/wt-new" : null,
                      input.runtimeMode,
                      input.interactionMode,
                    ),
                    runs: [],
                    messages: [],
                    providerThreads: [
                      {
                        id: `pt:${input.threadId}`,
                        status: "open",
                        contextUsage: { usedTokens: 10_000, maxTokens: 1_000_000 },
                      },
                    ],
                    providerTurns: [],
                    turnItems: [],
                    runtimeRequests: [],
                  });
                  return Effect.succeed({ threadId: input.threadId });
                },
              } as never),
              Layer.succeed(ThreadManagement.ThreadManagementService, {
                getThreadRecords: (id: ThreadId) => Effect.succeed(threadRecords.get(id) ?? null),
                getThreadShell: (id: ThreadId) =>
                  Effect.succeed(threadRecords.get(id)?.thread ?? null),
                sendToThread: (input: any) => {
                  const runId = RunId.make(`run:p1-${++nextRunNum}`);
                  sentCalls.push({
                    threadId: input.threadId,
                    commandId: String(input.commandId),
                    messageId: String(input.messageId),
                    text: input.text,
                    freshContext: input.freshContext,
                  });
                  const rec = threadRecords.get(input.threadId);
                  if (rec) {
                    rec.messages.push({ id: String(input.messageId), runId });
                    rec.runs.push({
                      id: runId,
                      ordinal: rec.runs.length + 1,
                      status: sendDeliveryMode === "queued" ? "queued" : "running",
                      userMessageId: String(input.messageId),
                    });
                  }
                  return Effect.succeed({ delivery: sendDeliveryMode, run: { id: runId } });
                },
                interruptThread: () => Effect.void,
              } as never),
              Layer.succeed(EventSink.EventSinkV2, {
                latestSequence: () => Effect.succeed(1),
                stream: () =>
                  Stream.unwrap(
                    Effect.gen(function* () {
                      const sub = yield* PubSub.subscribe(eventPubSub);
                      yield* Deferred.succeed(observerReady, undefined);
                      return Stream.fromSubscription(sub);
                    }),
                  ),
              } as never),
              Layer.succeed(SecureRandom.SecureRandom, {
                uuidV4: () => Effect.sync(() => `p1-${++seq}`),
              } as never),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const service = yield* RoomService.RoomService;
          const created = yield* service.createRoom({
            threadId: leadThread,
            title: "Phase 1 Room",
            whiteboard: "OLD_SECRET_WHITEBOARD_FRAGMENT",
            wakePolicy: "assisted",
            hopBudgetPerHumanTurn: 4,
          });
          const roomId = created.room.id;

          // Scenario 3: `local` seats bind explicitly to project root (NEVER inherit lead worktree).
          const afterLocal1 = yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("local-a"),
            workspaceMode: "local",
            responsibility: "负责主目录修改 A",
            modelSelection: { instanceId: "codex" as any, model: "gpt-5" },
          });
          const afterLocal2 = yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("local-b"),
            workspaceMode: "local",
            responsibility: "负责主目录修改 B",
            modelSelection: { instanceId: "codex" as any, model: "gpt-5" },
          });
          expect(launchedStrategies[0]?.strategy).toEqual({ type: "root" });
          expect(launchedStrategies[0]?.runtimeMode).toBe("full-access");
          expect(launchedStrategies[0]?.interactionMode).toBe("default");
          expect(launchedStrategies[1]?.strategy).toEqual({ type: "root" });

          const seatA = afterLocal1.seats.find((s) => s.handle === "local-a")!;
          const seatB = afterLocal2.seats.find((s) => s.handle === "local-b")!;

          // Attaching a worktree thread as `local` MUST fail policy validation.
          const wtThread = ThreadId.make("thread:wrong-wt");
          threadRecords.set(wtThread, {
            thread: makeThread(wtThread, "/tmp/wt-other"),
            runs: [],
            messages: [],
            providerThreads: [],
            providerTurns: [],
            turnItems: [],
            runtimeRequests: [],
          });
          const badLocalAttach = yield* Effect.exit(
            service.addSeat({
              roomId,
              handle: RoomHandle.make("bad-local"),
              threadId: wtThread,
              workspaceMode: "local",
            }),
          );
          expect(Exit.isFailure(badLocalAttach)).toBe(true);

          // Record noise entries that MUST NOT leak into `clean` or `handoff` V2 capsules.
          yield* store.appendEntry({
            roomId,
            kind: "agent_post",
            fromHandle: "someone",
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            text: "NOISY_HISTORICAL_CHAT_ENTRY_SHOULD_NOT_LEAK",
            now: NOW,
          });

          // Scenario 1: Local busy queued handoff reads REAL `run.id`, persists `handoffRunId`,
          // reconciles cleanly on completion, and never gets stuck in `already has a handoff in flight`.
          sendDeliveryMode = "queued";
          const queuedHandoff = yield* service.handoffSeat({
            roomId,
            seatId: seatA.seatId,
            contextMode: "handoff",
            handoffCard: {
              completedAndDecisions: "完成基础契约",
              inProgressAndBlockers: "待联调",
              artifactRefs: ["contracts/room.ts"],
              constraints: "严禁改动无关模块",
            },
            note: "继续下一步",
          });
          expect(queuedHandoff.status).toBe("queued");
          expect(queuedHandoff.runId).toMatch(/^run:p1-/);
          expect(queuedHandoff.contextGeneration).toBe(1);
          const sentHandoff = sentCalls.at(-1)!;
          expect(sentHandoff.freshContext).toBe(true);
          expect(sentHandoff.messageId).toBe(`${sentHandoff.commandId}:msg`);
          // V2 handoff capsule carries structured card and does NOT scrape recent chat entries.
          expect(sentHandoff.text).toContain("完成基础契约");
          expect(sentHandoff.text).not.toContain("NOISY_HISTORICAL_CHAT_ENTRY_SHOULD_NOT_LEAK");

          const seatAPending = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === seatA.seatId,
          )!;
          expect(seatAPending.handoffRunId).toBe(queuedHandoff.runId);
          expect(seatAPending.handoffInFlightGen).toBe(1);

          // Simulate restart reconciliation while run is completed.
          const recA = threadRecords.get(seatA.threadId)!;
          recA.runs.at(-1)!.status = "completed";
          const reconciled = yield* service.reconcileInFlightHandoffs();
          expect(reconciled.committed).toBe(1);
          const seatAAfter = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === seatA.seatId,
          )!;
          expect(seatAAfter.contextGeneration).toBe(2);
          expect(seatAAfter.handoffInFlightGen).toBeNull();
          expect(seatAAfter.handoffRunId).toBeNull();

          // Scenario 1b: Restart reconciliation on failed run rolls back reservation safely.
          const queuedB = yield* service.handoffSeat({
            roomId,
            seatId: seatB.seatId,
            contextMode: "handoff",
            note: "seat B independent handoff",
          });
          expect(queuedB.status).toBe("queued");
          const recB = threadRecords.get(seatB.threadId)!;
          recB.runs.at(-1)!.status = "failed";
          const recFail = yield* service.reconcileInFlightHandoffs();
          expect(recFail.released).toBe(1);
          const seatBAfterFail = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === seatB.seatId,
          )!;
          expect(seatBAfterFail.contextGeneration).toBe(1);
          expect(seatBAfterFail.handoffInFlightGen).toBeNull();

          // Scenario 1c: Unknown outcome (runId set but missing from DB) keeps lock (never blindly resends).
          yield* store.reserveSeatHandoff({
            roomId,
            seatId: seatB.seatId,
            expectedGeneration: 1,
            clientRequestId: "room_handoff:unknown:g1",
            now: NOW,
          });
          yield* store.markSeatHandoffQueued({
            roomId,
            seatId: seatB.seatId,
            clientRequestId: "room_handoff:unknown:g1",
            runId: "run:missing-receipt",
          });
          const recUnknown = yield* service.reconcileInFlightHandoffs();
          expect(recUnknown.unknown).toBe(1);
          const seatBStillLocked = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === seatB.seatId,
          )!;
          expect(seatBStillLocked.handoffInFlightGen).toBe(1);
          yield* store.releaseSeatHandoff({
            roomId,
            seatId: seatB.seatId,
            clientRequestId: "room_handoff:unknown:g1",
          });

          // Scenario 2: `clean` mode contains ZERO whiteboard, ZERO recentEntries, ZERO `<t3_room_delta>`.
          // Also verifies P0-1/P0-4: `started` stays in-flight (does NOT commit G2 early), and clean
          // isolation is strictly bound to the clean messageId/runId (earlier queued messages NEVER steal it!).
          sendDeliveryMode = "started";
          const cleanHandoff = yield* service.handoffSeat({
            roomId,
            seatId: seatA.seatId,
            contextMode: "clean",
            note: "执行纯净单任务",
            artifactRefs: [{ path: "docs/spec.md", label: "规范" }],
          });
          expect(cleanHandoff.status).toBe("started");
          expect(cleanHandoff.contextGeneration).toBe(2);
          const cleanSent = sentCalls.at(-1)!;
          expect(cleanSent.text).toContain("负责主目录修改 A");
          expect(cleanSent.text).toContain("执行纯净单任务");
          expect(cleanSent.text).toContain("规范: docs/spec.md");
          expect(cleanSent.text).not.toContain("OLD_SECRET_WHITEBOARD_FRAGMENT");
          expect(cleanSent.text).not.toContain("NOISY_HISTORICAL_CHAT_ENTRY_SHOULD_NOT_LEAK");
          expect(cleanSent.text).not.toContain("<t3_room_delta");
          // An earlier unrelated queued message does NOT steal delta suppression from the clean message.
          const earlierMessageDelta = yield* prepareRoomDeltaForProviderTurn({
            roomStore: store,
            environmentId: ENV_ID,
            threadId: seatA.threadId,
            messageId: "msg:earlier-queued" as any,
          });
          expect(earlierMessageDelta).not.toBeNull();
          // The clean message itself strictly suppresses `<t3_room_delta>` even on retry!
          const deltaOnCleanTurn = yield* prepareRoomDeltaForProviderTurn({
            roomStore: store,
            environmentId: ENV_ID,
            threadId: seatA.threadId,
            messageId: cleanSent.messageId as any,
          });
          expect(deltaOnCleanTurn).toBeNull();
          const deltaOnCleanRetry = yield* prepareRoomDeltaForProviderTurn({
            roomStore: store,
            environmentId: ENV_ID,
            threadId: seatA.threadId,
            messageId: cleanSent.messageId as any,
          });
          expect(deltaOnCleanRetry).toBeNull();
          // Complete the clean run via reconciliation -> advances G2 -> G3 and clears old handoffCard.
          recA.runs.at(-1)!.status = "completed";
          yield* service.reconcileInFlightHandoffs();
          const seatAAfterClean = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === seatA.seatId,
          )!;
          expect(seatAAfterClean.contextGeneration).toBe(3);
          expect(seatAAfterClean.handoffCard).toBeNull();

          // Scenario 2b: Card bounding + 400K / 70% min hard limit + idle rotation + pending approval deferral.
          const boundedCard = buildBoundedSeatHandoffCard({
            card: {
              completedAndDecisions: "A".repeat(1_200),
              inProgressAndBlockers: "B".repeat(900),
              artifactRefs: Array.from({ length: 10 }, (_, i) => `file-${i}.ts`),
              constraints: "C".repeat(600),
            },
            generation: 1,
            now: NOW,
          });
          const totalCardChars =
            boundedCard.completedAndDecisions.length +
            boundedCard.inProgressAndBlockers.length +
            boundedCard.constraints.length +
            boundedCard.artifactRefs.reduce((s, r) => s + r.length, 0);
          expect(totalCardChars).toBeLessThanOrEqual(ROOM_HANDOFF_CARD_MAX_CHARS);

          const v2Capsule = buildHandoffCapsuleV2({
            room: created.room,
            seat: seatA,
            card: boundedCard,
            note: "next",
          });
          expect(v2Capsule).toContain("交接卡");
          expect(v2Capsule).not.toContain("NOISY_HISTORICAL_CHAT_ENTRY_SHOULD_NOT_LEAK");

          const cleanPrompt = buildCleanDispatchPrompt({
            seat: seatA,
            task: "only task",
            artifactRefs: [{ path: "a.ts" }],
          });
          expect(cleanPrompt).not.toContain("OLD_SECRET_WHITEBOARD_FRAGMENT");
          expect(cleanPrompt).not.toContain("<t3_room_delta");

          // 1M window -> hard limit min(400K, 700K) = 400K.
          expect(
            evaluateSeatContextLifecycle({
              usedTokens: 400_000,
              modelMaxTokens: 1_000_000,
              lastActiveAt: NOW,
              nowMs: Date.parse(NOW),
            }).action,
          ).toBe("rotate");
          // 200K window -> hard limit min(400K, 140K) = 140K.
          expect(
            evaluateSeatContextLifecycle({
              usedTokens: 140_000,
              modelMaxTokens: 200_000,
              lastActiveAt: NOW,
              nowMs: Date.parse(NOW),
            }).action,
          ).toBe("rotate");
          // Idle rotation after 12h.
          expect(
            evaluateSeatContextLifecycle({
              roomPolicy: { idleRotateAfterMs: 12 * 60 * 60 * 1000 },
              usedTokens: 1_000,
              modelMaxTokens: 1_000_000,
              lastActiveAt: "2026-12-21T00:00:00.000Z",
              nowMs: Date.parse("2026-12-21T13:00:00.000Z"),
            }),
          ).toMatchObject({ action: "rotate", reason: "idle_rotate" });

          // Pending approval prevents forced handoff and records `pendingHandoffMode`.
          recB.runtimeRequests = [{ id: "req:pending", status: "pending", kind: "approval" }];
          const deferredHandoff = yield* service.handoffSeat({
            roomId,
            seatId: seatB.seatId,
            contextMode: "handoff",
            note: "wait for approval",
          });
          expect(deferredHandoff.status).toBe("queued");
          const seatBDeferred = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === seatB.seatId,
          )!;
          expect(seatBDeferred.pendingHandoffMode).toBe("handoff");

          // `sendSeat` records owner direct message with `injectToDelta: false`.
          const direct = yield* service.sendSeat({
            roomId,
            seatId: seatA.seatId,
            text: "直接发给 local-a 的消息",
          });
          expect(direct.entry?.injectToDelta).toBe(false);
          expect(direct.runId).toMatch(/^run:p1-/);
          const afterDirectDelta = yield* prepareRoomDeltaForProviderTurn({
            roomStore: store,
            environmentId: ENV_ID,
            threadId: seatA.threadId,
          });
          expect(afterDirectDelta?.context ?? "").not.toContain("直接发给 local-a 的消息");

          // Dedupe by `sourceRunId` prefers explicit `agent_post` over duplicate `turn_summary`.
          const deduped = dedupeRoomEntriesBySourceRunId([
            {
              seq: 1,
              id: "e1" as any,
              roomId,
              kind: "agent_post",
              fromSeatId: seatA.seatId,
              fromHandle: seatA.handle,
              toHandles: [],
              wokenHandles: [],
              proposedWakeHandles: [],
              proposalApprovedAt: null,
              visibility: "room",
              sourceThreadId: seatA.threadId,
              sourceRunId: RunId.make("run:same"),
              runStatus: null,
              text: "显式汇报",
              createdAt: NOW,
            },
            {
              seq: 2,
              id: "e2" as any,
              roomId,
              kind: "turn_summary",
              fromSeatId: seatA.seatId,
              fromHandle: seatA.handle,
              toHandles: [],
              wokenHandles: [],
              proposedWakeHandles: [],
              proposalApprovedAt: null,
              visibility: "room",
              sourceThreadId: seatA.threadId,
              sourceRunId: RunId.make("run:same"),
              runStatus: "completed",
              text: "自动摘要",
              createdAt: NOW,
            },
          ]);
          expect(deduped).toHaveLength(1);
          expect(deduped[0]!.kind).toBe("agent_post");

          // Scenario 4: Room pause blocks agent wakes and Workflow starts; resume does NOT replay.
          expect(PROJECT_ROOM_WS_METHODS.projectRoomPause).toBe("projectRoom.pause");
          expect(PROJECT_ROOM_WS_METHODS.projectRoomResume).toBe("projectRoom.resume");
          expect(CLIENT_GUARDED_RPC_SCOPES[PROJECT_ROOM_WS_METHODS.projectRoomPause]).toBeDefined();
          expect(
            CLIENT_GUARDED_RPC_SCOPES[PROJECT_ROOM_WS_METHODS.projectRoomResume],
          ).toBeDefined();
          const pausedSnap = yield* service.pauseRoom({ roomId, reason: "人工复核中" });
          expect(pausedSnap.room.pausedAt).not.toBeNull();
          const sentBeforePause = sentCalls.length;
          const blockedWake = yield* Effect.exit(
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "local-a",
              text: "paused wake",
            }),
          );
          expect(Exit.isFailure(blockedWake)).toBe(true);
          expect(sentCalls.length).toBe(sentBeforePause);

          // Scenario 5: RoomWorkflowBridge idempotency, pause gate, seat target resolution,
          // and non-polluting progress projection (`injectToDelta: false`).
          const wfRuns = new Map<string, any>();
          const wfKeyToRunId = new Map<string, string>();
          let wfSeq = 0;
          const fakeWorkflows = {
            start: (workflow: string, _input: unknown, opts: { idempotencyKey: string }) =>
              Effect.sync(() => {
                const existing = wfKeyToRunId.get(opts.idempotencyKey);
                if (existing) return { runId: existing };
                const runId = `wf_run_${++wfSeq}`;
                wfKeyToRunId.set(opts.idempotencyKey, runId);
                wfRuns.set(runId, {
                  run: {
                    runId,
                    workflow,
                    idempotencyKey: opts.idempotencyKey,
                    version: 1,
                    title: workflow,
                    tags: [],
                    status: "running",
                    detail: null,
                    result: null,
                    pauses: 0,
                    startedAt: NOW,
                    updatedAt: NOW,
                    endedAt: null,
                  },
                  steps: [
                    {
                      name: "render",
                      kind: "wait",
                      status: "running",
                      attempts: 1,
                      detail: "等待审批",
                      threadId: null,
                      environmentId: null,
                      result: null,
                      said: null,
                      startedAt: NOW,
                      endedAt: null,
                    },
                  ],
                  references: [],
                  questions: [],
                });
                return { runId };
              }),
            get: (runId: string) => Effect.succeed(wfRuns.get(runId)),
            resume: (runId: string) =>
              Effect.sync(() => {
                const entry = wfRuns.get(runId);
                if (entry) entry.run.status = "running";
              }),
            cancel: (runId: string) =>
              Effect.sync(() => {
                const entry = wfRuns.get(runId);
                if (entry) entry.run.status = "cancelled";
              }),
          } as any;

          const bridge = makeRoomWorkflowBridge({
            roomStore: store,
            workflows: fakeWorkflows,
            localEnvironmentId: ENV_ID,
            getThreadModel: () => Effect.succeed({ instanceId: "codex" as any, model: "gpt-5" }),
          });

          // Blocked while room is paused!
          const blockedWf = yield* Effect.exit(
            bridge.startWorkflow({
              roomId,
              workflow: "generic-pipeline",
              input: { job: 1 },
              idempotencyKey: "biz-1",
            }),
          );
          expect(Exit.isFailure(blockedWf)).toBe(true);
          // Read-only list still works while paused.
          expect((yield* bridge.listWorkflows({ roomId })).length).toBe(0);

          // Resume room -> does not replay prior blocked wake; workflow start succeeds idempotently.
          const resumedSnap = yield* service.resumeRoom({ roomId });
          expect(resumedSnap.room.pausedAt).toBeNull();
          expect(sentCalls.length).toBe(sentBeforePause);

          const started1 = yield* bridge.startWorkflow({
            roomId,
            workflow: "generic-pipeline",
            input: { job: 1 },
            idempotencyKey: "biz-1",
            artifactRefs: [{ path: "out/report.json" }],
          });
          const started2 = yield* bridge.startWorkflow({
            roomId,
            workflow: "generic-pipeline",
            input: { job: 1 },
            idempotencyKey: "biz-1",
          });
          expect(started1.run.runId).toBe(started2.run.runId);
          expect(started1.projectedEntries.length).toBeGreaterThanOrEqual(1);
          expect(started1.projectedEntries.every((e) => e.injectToDelta === false)).toBe(true);
          expect(started1.projectedEntries[0]?.artifactRefs).toEqual([{ path: "out/report.json" }]);
          // Second idempotent call does not duplicate projected entries.
          expect(started2.projectedEntries.length).toBe(0);

          // Workflow progress entries MUST NOT pollute unrelated seat delta!
          const seatBUnread = yield* store.getUnreadWindowForSeat({
            roomId,
            seat: seatB,
            limit: 10,
          });
          expect(seatBUnread.entries.some((e) => e.fromHandle === "workflow")).toBe(false);

          // Resolve seat handle into workflow step launch target (`clean` vs `seat_thread`).
          const cleanTarget = yield* bridge.resolveStepTarget({
            roomId,
            handle: "local-a",
            executionMode: "clean",
          });
          expect(cleanTarget.workspaceMode).toBe("local");
          expect(cleanTarget.launch?.workspace).toEqual({ type: "root" });
          expect(cleanTarget.launch?.runtimeMode).toBe("full-access");
          expect(cleanTarget.freshContext).toBe(true);
          expect("thread" in cleanTarget).toBe(false);

          const seatTarget = yield* bridge.resolveStepTarget({
            roomId,
            handle: "local-a",
            executionMode: "seat_thread",
          });
          expect(seatTarget.thread).toBe(seatA.threadId);
          expect(seatTarget.freshContext).toBe(false);
          expect("launch" in seatTarget).toBe(false);
        }).pipe(Effect.provide(testLayer), Effect.scoped);
      } finally {
        db.close();
      }
    }),
);

it.effect(
  "adversarial P0/P1 regressions: started-then-failed, fresh attemptId retry, legacy unknown lock, card overwrite conflict, pause agent gates, cross-room workflow rejection, owner send idempotency",
  () =>
    Effect.gen(function* () {
      const db = new NodeSqlite.DatabaseSync(":memory:");
      let seq = 0;
      const store = makeRoomStoreFromDatabase(db, {
        uuidV4: Effect.sync(() => `adv-${++seq}`),
      });
      const eventPubSub = yield* PubSub.unbounded<any>();
      const threadRecords = new Map<ThreadId, any>();
      const sentCalls: Array<{
        threadId: ThreadId;
        commandId: string;
        messageId: string;
        text: string;
      }> = [];
      let nextRunNum = 0;
      let nextSendMode: "started" | "queued" = "started";

      const ADV_PROJECT_ID = ProjectId.make("proj:adv");
      const makeThread = (id: ThreadId, worktreePath: string | null = null) => ({
        id,
        projectId: ADV_PROJECT_ID,
        title: `Thread ${id}`,
        modelSelection: { instanceId: "codex" as any, model: "gpt-5" },
        runtimeMode: "full-access" as const,
        interactionMode: "default" as const,
        worktreePath,
        branch: worktreePath ? "feat/wt" : "main",
        deletedAt: null,
        delegatedFrom: null,
        lineage: { parentThreadId: null, relationshipToParent: "root" },
        parentThreadId: null,
        pullRequests: [],
      });

      const leadThread = ThreadId.make("thread:adv-lead");
      // Root lead thread -> MUST persist workspaceMode: "local" (not hardcoded "worktree"!).
      threadRecords.set(leadThread, {
        thread: makeThread(leadThread, null),
        runs: [],
        messages: [],
        providerThreads: [{ id: "pt:lead", status: "open", contextUsage: null }],
        providerTurns: [],
        turnItems: [],
        runtimeRequests: [],
      });

      const testLayer = RoomService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(RoomStore, store),
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(ENV_ID),
            } as never),
            Layer.succeed(ProjectService.ProjectService, {
              getById: (id: ProjectId) =>
                Effect.succeedSome({
                  id,
                  title: "Repo Adv",
                  workspaceRoot: "/tmp/repo-adv",
                  defaultModelSelection: null,
                }),
            } as never),
            Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
            Layer.succeed(ThreadLaunchService, {
              launch: (input: any) => {
                threadRecords.set(input.threadId, {
                  thread: makeThread(input.threadId, null),
                  runs: [],
                  messages: [],
                  providerThreads: [
                    { id: `pt:${input.threadId}`, status: "open", contextUsage: null },
                  ],
                  providerTurns: [],
                  turnItems: [],
                  runtimeRequests: [],
                });
                return Effect.succeed({ threadId: input.threadId });
              },
            } as never),
            Layer.succeed(ThreadManagement.ThreadManagementService, {
              getThreadRecords: (id: ThreadId) => Effect.succeed(threadRecords.get(id) ?? null),
              getThreadShell: (id: ThreadId) =>
                Effect.succeed(threadRecords.get(id)?.thread ?? null),
              sendToThread: (input: any) => {
                const runId = RunId.make(`run:adv-${++nextRunNum}`);
                sentCalls.push({
                  threadId: input.threadId,
                  commandId: String(input.commandId),
                  messageId: String(input.messageId),
                  text: input.text,
                });
                const rec = threadRecords.get(input.threadId);
                if (rec) {
                  rec.messages.push({ id: String(input.messageId), runId });
                  rec.runs.push({
                    id: runId,
                    ordinal: rec.runs.length + 1,
                    status: nextSendMode === "queued" ? "queued" : "running",
                    userMessageId: String(input.messageId),
                  });
                }
                return Effect.succeed({ delivery: nextSendMode, run: { id: runId } });
              },
              interruptThread: () => Effect.void,
            } as never),
            Layer.succeed(EventSink.EventSinkV2, {
              latestSequence: () => Effect.succeed(1),
              stream: () =>
                Stream.unwrap(
                  Effect.gen(function* () {
                    const sub = yield* PubSub.subscribe(eventPubSub);
                    return Stream.fromSubscription(sub);
                  }),
                ),
            } as never),
            Layer.succeed(SecureRandom.SecureRandom, {
              uuidV4: () => Effect.sync(() => `adv-${++seq}`),
            } as never),
          ),
        ),
      );

      try {
        yield* Effect.gen(function* () {
          const service = yield* RoomService.RoomService;
          const created = yield* service.createRoom({
            threadId: leadThread,
            title: "Adv Room",
            wakePolicy: "assisted",
            hopBudgetPerHumanTurn: 3,
          });
          const roomId = created.room.id;
          // P1-8: lead on root checkout persists workspaceMode = "local" (not "worktree").
          const leadSeat = created.seats.find((s) => s.role === "lead")!;
          expect(leadSeat.workspaceMode).toBe("local");

          const afterAdd = yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("worker"),
            workspaceMode: "local",
            modelSelection: { instanceId: "codex" as any, model: "gpt-5" },
          });
          const worker = afterAdd.seats.find((s) => s.handle === "worker")!;

          // P0-1 & P0-2: `started` handoff followed by FAILED run does NOT bump generation,
          // and retry produces a brand-new attemptId / commandId / messageId.
          nextSendMode = "started";
          const attempt1 = yield* service.handoffSeat({
            roomId,
            seatId: worker.seatId,
            contextMode: "handoff",
            handoffCard: {
              completedAndDecisions: "ORIGINAL_CARD_MUST_SURVIVE_CONFLICT",
              inProgressAndBlockers: "waiting run",
            },
          });
          expect(attempt1.status).toBe("started");
          expect(attempt1.contextGeneration).toBe(1);
          const firstCmdId = sentCalls.at(-1)!.commandId;
          const firstMsgId = sentCalls.at(-1)!.messageId;

          // P0-5: conflicting handoff while in-flight MUST NOT overwrite handoffCard or pending fields!
          const conflictExit = yield* Effect.exit(
            service.handoffSeat({
              roomId,
              seatId: worker.seatId,
              contextMode: "handoff",
              handoffCard: {
                completedAndDecisions: "ATTACKER_OVERWRITE_CARD",
              },
              note: "should fail",
            }),
          );
          expect(Exit.isFailure(conflictExit)).toBe(true);
          const midSeat = (yield* store.listSeats(roomId)).find((s) => s.seatId === worker.seatId)!;
          expect(midSeat.handoffCard?.completedAndDecisions).toBe(
            "ORIGINAL_CARD_MUST_SURVIVE_CONFLICT",
          );

          // Fail attempt 1 run -> reconcile releases cleanly without advancing generation.
          threadRecords.get(worker.threadId)!.runs.at(-1)!.status = "failed";
          const rec1 = yield* service.reconcileInFlightHandoffs();
          expect(rec1.released).toBe(1);
          const afterFail = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === worker.seatId,
          )!;
          expect(afterFail.contextGeneration).toBe(1);
          expect(afterFail.handoffInFlightGen).toBeNull();

          // Retry produces distinct attemptId, commandId, and messageId (never replays stale receipt!).
          const attempt2 = yield* service.handoffSeat({
            roomId,
            seatId: worker.seatId,
            contextMode: "handoff",
          });
          const secondCmdId = sentCalls.at(-1)!.commandId;
          const secondMsgId = sentCalls.at(-1)!.messageId;
          expect(attempt2.attemptId).not.toBe(attempt1.attemptId);
          expect(secondCmdId).not.toBe(firstCmdId);
          expect(secondMsgId).not.toBe(firstMsgId);
          // Finish attempt 2 cleanly.
          threadRecords.get(worker.threadId)!.runs.at(-1)!.status = "completed";
          yield* service.reconcileInFlightHandoffs();

          // P0-3: Legacy random clientRequestId without CommandReceiptStore MUST remain locked as `unknown`.
          yield* store.reserveSeatHandoff({
            roomId,
            seatId: worker.seatId,
            expectedGeneration: 2,
            clientRequestId: "legacy-random-id-xyz",
            now: NOW,
          });
          const legacyRec = yield* service.reconcileInFlightHandoffs();
          expect(legacyRec.unknown).toBe(1);
          expect(legacyRec.released).toBe(0);
          const stillLocked = (yield* store.listSeats(roomId)).find(
            (s) => s.seatId === worker.seatId,
          )!;
          expect(stillLocked.handoffInFlightGen).toBe(2);
          yield* store.releaseSeatHandoff({
            roomId,
            seatId: worker.seatId,
            clientRequestId: "legacy-random-id-xyz",
          });

          // P0-11, P0-12 & P1-7: Owner sendSeat resets hop budget, records kind="owner_message",
          // is idempotent by clientRequestId, and keeps same-runId Owner Q&A + seat reply.
          yield* store.incrementHopsUsed({ roomId, delta: 2, now: NOW });
          const sendsBefore = sentCalls.length;
          const ownerSend1 = yield* service.sendSeat({
            roomId,
            seatId: worker.seatId,
            text: "请核对边界条件",
            clientRequestId: "req:owner-idem-1",
          });
          const ownerSend2 = yield* service.sendSeat({
            roomId,
            seatId: worker.seatId,
            text: "请核对边界条件",
            clientRequestId: "req:owner-idem-1",
          });
          expect(sentCalls.length).toBe(sendsBefore + 1);
          expect(ownerSend1.entry?.kind).toBe("owner_message");
          expect(ownerSend2.entry?.id).toBe(ownerSend1.entry?.id);
          expect((yield* store.getRoom(roomId))!.hopsUsedSinceHuman).toBe(0);

          // P0-7: Paused room blocks agent handoff and agent addSeat with initialPrompt.
          yield* service.pauseRoom({ roomId, reason: "暂停审核" });
          const blockedAgentHandoff = yield* Effect.exit(
            service.handoffSeat({
              roomId,
              seatId: worker.seatId,
              actor: "agent",
            }),
          );
          expect(Exit.isFailure(blockedAgentHandoff)).toBe(true);
          const blockedAgentAddWithPrompt = yield* Effect.exit(
            service.addSeat({
              roomId,
              handle: RoomHandle.make("blocked-seat"),
              workspaceMode: "local",
              modelSelection: { instanceId: "codex" as any, model: "gpt-5" },
              initialPrompt: "do work now",
              actor: "agent",
            }),
          );
          expect(Exit.isFailure(blockedAgentAddWithPrompt)).toBe(true);
          yield* service.resumeRoom({ roomId });

          // P0-8 & P0-10: Cross-room workflow rejection & pauseWorkflow explicit unsupported error.
          const room2Lead = ThreadId.make("thread:room2-lead");
          threadRecords.set(room2Lead, {
            thread: makeThread(room2Lead, null),
            runs: [],
            messages: [],
            providerThreads: [{ id: "pt:r2", status: "open", contextUsage: null }],
            providerTurns: [],
            turnItems: [],
            runtimeRequests: [],
          });
          const room2 = yield* service.createRoom({
            threadId: room2Lead,
            title: "Room 2",
          });
          const otherRoomId = room2.room.id;
          const wfStoreMap = new Map<string, any>();
          const bridge = makeRoomWorkflowBridge({
            roomStore: store,
            localEnvironmentId: ENV_ID,
            workflows: {
              start: (workflow: string, _input: unknown, opts: { idempotencyKey: string }) =>
                Effect.sync(() => {
                  const runId = `wf_adv_${opts.idempotencyKey}`;
                  wfStoreMap.set(runId, {
                    run: {
                      runId,
                      workflow,
                      idempotencyKey: opts.idempotencyKey,
                      version: 1,
                      title: workflow,
                      tags: [],
                      status: "running",
                      detail: null,
                      result: null,
                      pauses: 0,
                      startedAt: NOW,
                      updatedAt: NOW,
                      endedAt: null,
                    },
                    steps: [],
                    references: [],
                    questions: [],
                  });
                  return { runId };
                }),
              get: (runId: string) => Effect.succeed(wfStoreMap.get(runId)),
              cancel: () => Effect.void,
              resume: () => Effect.void,
            } as any,
          });
          const wfStarted = yield* bridge.startWorkflow({
            roomId,
            workflow: "demo-wf",
            input: {},
            idempotencyKey: "key-1",
          });
          // Cross-room get/cancel/pause MUST reject with not_found.
          const crossGet = yield* Effect.exit(
            bridge.getWorkflow({ roomId: otherRoomId, runId: wfStarted.run.runId }),
          );
          const crossCancel = yield* Effect.exit(
            bridge.cancelWorkflow({ roomId: otherRoomId, runId: wfStarted.run.runId }),
          );
          expect(Exit.isFailure(crossGet)).toBe(true);
          expect(Exit.isFailure(crossCancel)).toBe(true);
          // pauseWorkflow MUST explicitly refuse (never fake pausedAt in DB).
          const fakePause = yield* Effect.exit(
            bridge.pauseWorkflow({ roomId, runId: wfStarted.run.runId, reason: "try fake" }),
          );
          expect(Exit.isFailure(fakePause)).toBe(true);
          const linkAfterPauseAttempt = yield* store.getRoomWorkflowLink(
            roomId,
            wfStarted.run.runId,
          );
          expect(linkAfterPauseAttempt?.pausedAt).toBeNull();

          // P1-3: summary carries seatThreadRefs with environmentId.
          const summaryList = yield* service.listRooms({});
          const r1Summary = summaryList.rooms.find((r) => r.room.id === roomId)!;
          expect(r1Summary.seatThreadRefs?.length).toBeGreaterThanOrEqual(2);
          expect(r1Summary.seatThreadRefs?.every((r) => r.environmentId === ENV_ID)).toBe(true);
        }).pipe(Effect.provide(testLayer), Effect.scoped);
      } finally {
        db.close();
      }
    }),
);
