import * as Schema from "effect/Schema";
import { ProjectRoomPostMessageInput } from "@t3tools/contracts/room";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as ServerConfig from "../config.ts";
import { createPendingAttachmentId } from "../attachmentStore.ts";
import * as NodeSqlite from "node:sqlite";

import {
  projectRoomTimeline,
  firstRoomUnread,
} from "../../../../packages/client-runtime/src/room-inbox.ts";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { CLIENT_GUARDED_RPC_SCOPES } from "@t3tools/contracts/clientRpcPermissions";
import {
  CommandId,
  MessageId,
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  isRoomMilestone,
  PROJECT_ROOM_WS_METHODS,
  ProjectRoomError,
  ROOM_DELTA_MAX_CHARS,
  ROOM_DELTA_MAX_ITEMS,
  ROOM_HANDOFF_CAPSULE_MAX_CHARS,
  ROOM_HANDOFF_CARD_MAX_CHARS,
  RoomHandle,
  RoomId,
  type ProjectRoomEntry,
  type RoomSeatId,
} from "@t3tools/contracts/room";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import {
  backgroundWorkHoldsCompletion,
  derivePendingBackgroundWork,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import { ThreadLaunchService } from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { PeerLinkError } from "@t3tools/contracts/peerLink";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import {
  buildBoundedSeatHandoffCard,
  buildCleanDispatchPrompt,
  buildCompactRoomDelta,
  buildHandoffCapsuleV2,
  buildHandoffCapsuleWithSeqs,
  dedupeRoomEntriesBySourceRunId,
  deriveFallbackSeatHandoffCard,
  evaluateSeatContextLifecycle,
  formatTurnCompleteSummary,
} from "./RoomDeltaBuilder.ts";
import * as RoomService from "./RoomService.ts";
import * as BoardStore from "../taskboard/TaskboardStore.ts";
import * as BoardService from "../taskboard/TaskboardService.ts";
import { withRemoteWork } from "../taskboard/TaskboardPeerRelay.ts";
import { TaskboardService } from "../taskboard/TaskboardService.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import { makeRoomStoreFromDatabase, RoomStore } from "./RoomStore.ts";
import {
  appendRoomDeltaForProviderTurn,
  prepareRoomDeltaForProviderTurn,
} from "./RoomTurnContext.ts";
import { makeRoomWorkflowBridge } from "./RoomWorkflowBridge.ts";
import {
  canonicalizeWriteScopePath,
  sharedLocalWriteLockArbitrator,
  writeScopesOverlap,
} from "./RoomWriteLock.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- creates a real temp directory and symlink to test canonicalWriteScopePath
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- joins real temp directory paths for symlink resolution assertions
import * as NodePath from "node:path";

const NOW = IsoDateTime.make("2026-12-21T16:00:00.000Z");
const ENV_ID = EnvironmentId.make("env:local");
const REPO_A = ProjectId.make("proj:repo-a");
const REPO_B = ProjectId.make("proj:repo-b");

it("keeps unresolved receipts across store recreation without evicting old attempts", () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "room-receipts-"));
  const filename = NodePath.join(dir, "rooms.sqlite");
  let db = new NodeSqlite.DatabaseSync(filename);
  try {
    const first = makeRoomStoreFromDatabase(db).ownerReceipts;
    for (let i = 0; i < 514; i++)
      expect(first.beginSubmission(String(i), "digest", "peer", "target")).toBe(true);
    db.close();
    db = new NodeSqlite.DatabaseSync(filename);
    const next = makeRoomStoreFromDatabase(db).ownerReceipts;
    expect(next.beginSubmission("0", "digest", "peer", "target")).toBe(false);
    expect(next.pendingReceipts.get("0")).toMatchObject({
      pairingId: "peer",
      target: "target",
      runId: null,
    });
  } finally {
    db.close();
    NodeFS.rmSync(dir, { recursive: true });
  }
});

function makeTestStore() {
  const db = new NodeSqlite.DatabaseSync(":memory:");
  let seq = 0;
  const store = makeRoomStoreFromDatabase(db, {
    uuidV4: Effect.sync(() => `test-${++seq}`),
  });
  return { db, store };
}

it.effect(
  "transfers a Director once, preserves active work across two transfers and routes late receipts",
  () =>
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "director-test-"));
      yield* Effect.addFinalizer(() => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true })));
      const path = NodePath.join(dir, "board.sqlite");
      const db = new NodeSqlite.DatabaseSync(NodePath.join(dir, "rooms.sqlite"));
      yield* Effect.addFinalizer(() => Effect.sync(() => db.close()));
      const store = makeRoomStoreFromDatabase(db, { taskboardDbPath: path });
      const source = ThreadId.make("thread:original"),
        next = ThreadId.make("thread:next"),
        last = ThreadId.make("thread:last");
      const child = {
        id: "child:1",
        origin: "app_owned",
        threadId: source,
        childThreadId: null,
        taskboardTaskId: 1,
        taskboardEnvironmentId: ENV_ID,
        remoteChild: {
          environmentId: "env:b",
          threadId: "thread:b",
          runId: "run:b",
          label: "Linux",
        },
        status: "running",
        result: null as string | null,
        updatedAt: DateTime.makeUnsafe(NOW),
      };
      const archives: ThreadId[] = [];
      let archivedAt: string | null = null;
      let pending = true;
      let project = REPO_B;
      const lookup = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      let blockLookup = false;
      const sent: ThreadId[] = [];
      const records = (id: ThreadId) =>
        Effect.succeed({
          thread: {
            id,
            archivedAt: id === source ? archivedAt : null,
            projectId: id === source ? REPO_A : project,
            worktreePath: null,
            deletedAt: null,
            title: String(id),
            lineage: { parentThreadId: null, rootThreadId: id, relationshipToParent: null },
          },
          runs: [],
          providerThreads: [],
          providerTurns: [],
          turnItems: [],
          runtimeRequests: pending && id === next ? [{ status: "pending" }] : [],
          subagents: id === source ? [child] : [],
        });
      const events = yield* Queue.unbounded<unknown>();
      // Wait for the durable observer checkpoint, including asynchronous SQLite reads.
      const questionSeen = yield* Deferred.make<void>();
      const resultSeen = yield* Deferred.make<void>();
      const layer = RoomService.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(RoomStore, {
              ...store,
              setObserverSequence: (sequence) =>
                store
                  .setObserverSequence(sequence)
                  .pipe(
                    Effect.tap(() =>
                      sequence === 3
                        ? Deferred.succeed(questionSeen, undefined)
                        : sequence === 5
                          ? Deferred.succeed(resultSeen, undefined)
                          : Effect.void,
                    ),
                  ),
            }),
            BoardService.layer.pipe(Layer.provide(BoardStore.layerFromPath(path))),
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(ENV_ID),
            } as never),
            Layer.succeed(ThreadManagement.ThreadManagementService, {
              getThreadRecords: records,
              getThreadShell: (id: ThreadId) =>
                records(id).pipe(Effect.map((value) => value.thread)),
              dispatch: (command: { type: string; threadId: ThreadId }) => {
                expect(command.type).toBe("thread.archive");
                archives.push(command.threadId);
                if (command.threadId === next) return Effect.fail("running local child");
                archivedAt = NOW;
                return Effect.void;
              },
              sendToThread: ({ threadId }: { threadId: ThreadId }) =>
                Effect.sync(() => {
                  sent.push(threadId);
                  return { delivery: "started" };
                }),
            } as never),
            Layer.succeed(ProjectService.ProjectService, {
              getById: () =>
                Effect.gen(function* () {
                  if (blockLookup) {
                    blockLookup = false;
                    yield* Deferred.succeed(lookup, undefined);
                    yield* Deferred.await(proceed);
                  }
                  return yield* Effect.succeedSome({
                    id: REPO_A,
                    title: "Host",
                    workspaceRoot: dir,
                  });
                }),
            } as never),
            Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
            Layer.succeed(ThreadLaunchService, {} as never),
            Layer.succeed(EventSink.EventSinkV2, {
              latestSequence: () => Effect.succeed(1),
              stream: () => Stream.fromQueue(events),
            } as never),
            Layer.succeed(SecureRandom.SecureRandom, {
              uuidV4: () => Effect.succeed("director-test"),
            } as never),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* RoomService.RoomService;
        const board = yield* TaskboardService;
        const { room } = yield* service.createRoom({
          threadId: source,
          title: "Home",
          whiteboard: "goal",
        });
        for (const title of ["active", "closed", "foreign", "parked"]) {
          const { task } = yield* board.create({ title });
          yield* board.claim({
            id: task.id,
            threadId: source,
            envId: title === "foreign" ? "env:b" : ENV_ID,
          });
        }
        yield* board.close({ id: 2, summary: "finished" });
        yield* board.park({ id: 4, reason: "blocked" });
        const request = {
          roomId: room.id,
          seatId: room.leadSeatId,
          takeover: {
            expectedThreadId: source,
            expectedDirectoryVersion: room.directoryVersion,
            threadId: next,
          },
        };
        expect((yield* Effect.flip(service.updateSeat(request))).code).toBe("policy_blocked");
        project = REPO_A;
        expect((yield* Effect.flip(service.updateSeat(request))).message).toContain("approvals");
        pending = false;
        db.exec(
          "CREATE TRIGGER fail_transfer BEFORE INSERT ON project_room_director_history BEGIN SELECT RAISE(ABORT,'rollback'); END",
        );
        yield* Effect.flip(service.updateSeat(request));
        expect((yield* board.get({ id: 1 })).task.currentThreadId).toBe(source);
        expect((yield* store.getRoom(room.id))?.leadThreadId).toBe(source);
        db.exec("DROP TRIGGER fail_transfer");
        // A direct message can pass its first check, then wait for workspace lookup.
        blockLookup = true;
        const stale = yield* service
          .sendSeat({ roomId: room.id, seatId: room.leadSeatId, text: "stale" })
          .pipe(Effect.exit, Effect.forkChild);
        yield* Deferred.await(lookup);
        const moved = yield* service.updateSeat(request);
        expect(archives).toEqual([source]);
        expect((yield* records(source)).thread.archivedAt).not.toBeNull();
        expect(child.status).toBe("running");
        yield* Deferred.succeed(proceed, undefined);
        expect(Exit.isFailure(yield* Fiber.join(stale))).toBe(true);
        expect(sent).toEqual([]);
        expect(moved.room).toMatchObject({
          id: room.id,
          leadThreadId: next,
          whiteboard: "goal",
          leadSeatId: room.leadSeatId,
          directoryVersion: room.directoryVersion + 1,
        });
        expect(moved.seats[0]).toMatchObject({ threadId: next, contextGeneration: 2 });
        expect(moved.entries.some((e) => e.visibility === "private" && e.text.includes("#1"))).toBe(
          true,
        );
        expect((yield* Effect.flip(service.updateSeat(request))).code).toBe("conflict");
        expect((yield* board.get({ id: 2 })).task.currentThreadId).toBe(source);
        expect((yield* board.get({ id: 3 })).task.currentThreadId).toBe(source);
        expect((yield* board.get({ id: 4 })).task).toMatchObject({
          status: "parked",
          currentThreadId: next,
        });
        const change = {
          ...request,
          takeover: {
            expectedThreadId: next,
            expectedDirectoryVersion: moved.room.directoryVersion,
            threadId: last,
          },
        };
        const final = yield* service.updateSeat(change);
        expect(archives).toEqual([source, next]);
        expect(final.room.leadThreadId).toBe(last);
        expect(final.seats[0]).toMatchObject({
          state: "cooking",
          waitingOnChildren: true,
          activeSubagentCount: 1,
          activeSubagents: [
            { id: child.id, environmentId: "env:b", threadId: "thread:b", isRemote: true },
          ],
        });
        expect((yield* service.listRooms({})).rooms[0]).toMatchObject({
          workingCount: 1,
          activeSubagentCount: 1,
          waitingOnChildrenCount: 1,
        });
        expect(yield* service.directorWork(final.seats[0]!)).toContain("#1 doing 执行中");
        expect(yield* store.directorSources(ENV_ID, last, 1)).toEqual([next, source]);
        expect(yield* store.directorSources(ENV_ID, last, 3)).toEqual([]);
        expect((yield* service.inheritedRemoteTask(ENV_ID, last, child.id as never))?.id).toBe(
          "child:1",
        );
        expect(yield* service.inheritedRemoteTask(ENV_ID, next, child.id as never)).toBeNull();
        const projected = withRemoteWork(
          board,
          { getThreadRecords: records } as never,
          ENV_ID,
          store,
        );
        expect((yield* projected.get({ id: 1 })).remoteWork).toHaveLength(1);
        yield* service.startObserver();

        const waiting = {
          ...child,
          remoteChild: {
            ...child.remoteChild,
            waitingForInput: true,
            pendingRequests: [
              { kind: "user_input", requestId: "one" },
              { kind: "approval", requestId: "two" },
              { kind: "approval", requestId: "three" },
            ],
          },
        };
        for (const sequence of [2, 3]) {
          yield* Queue.offer(events, {
            sequence,
            event: { type: "subagent.updated", threadId: source, payload: waiting },
          });
        }
        yield* Deferred.await(questionSeen);
        const questions = db
          .prepare(
            "SELECT visibility,text FROM project_room_entries WHERE id LIKE 'director-question:%'",
          )
          .all();
        expect(questions).toHaveLength(3);
        expect(questions.filter((q) => String(q.text).includes("待审批"))).toHaveLength(2);
        expect(questions[0]?.visibility).toBe("private");
        expect(questions[0]?.text).toContain("child:1");
        child.status = "completed";
        child.result = "PRIVATE_RESULT";
        for (const sequence of [4, 5])
          yield* Queue.offer(events, {
            sequence,
            event: { type: "subagent.updated", threadId: source, payload: child },
          });
        yield* Deferred.await(resultSeen);
        expect((yield* service.getRoom({ roomId: room.id })).seats[0]?.activeSubagentCount).toBe(0);
        expect((yield* projected.get({ id: 1 })).remoteWork?.[0]?.summary).toBe("PRIVATE_RESULT");
        const entries = db
          .prepare("SELECT text FROM project_room_entries WHERE id LIKE 'director-result:%'")
          .all();
        expect(entries).toHaveLength(1);
        expect(entries[0]?.text).not.toContain("PRIVATE_RESULT");
        expect(yield* service.directorWork(final.seats[0]!)).toContain("待核验");
        yield* board.claim({ id: 1, threadId: "elsewhere", envId: ENV_ID });
        expect(yield* service.inheritedRemoteTask(ENV_ID, last, child.id as never)).toBeNull();
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
);

it.effect.each(["user_input", "approval", "legacy"] as const)(
  "backfills a pending %s on takeover and deduplicates replays across two rounds",
  (kind) =>
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "director-legacy-q-"));
      yield* Effect.addFinalizer(() => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true })));
      const path = NodePath.join(dir, "board.sqlite");
      const db = new NodeSqlite.DatabaseSync(NodePath.join(dir, "rooms.sqlite"));
      yield* Effect.addFinalizer(() => Effect.sync(() => db.close()));
      const store = makeRoomStoreFromDatabase(db, { taskboardDbPath: path });
      const source = ThreadId.make("thread:legacy-original");
      const next = ThreadId.make("thread:legacy-next");
      const baseChild = {
        id: "child:legacy-1",
        origin: "app_owned",
        threadId: source,
        childThreadId: null,
        taskboardTaskId: 1,
        taskboardEnvironmentId: ENV_ID,
        remoteChild: {
          environmentId: "env:b",
          threadId: "thread:b",
          runId: "run:b",
          label: "Linux",
          waitingForInput: true,
          ...(kind === "legacy" ? {} : { pendingRequests: [{ kind, requestId: "first" }] }),
        },
        status: "waiting",
        result: null as string | null,
        updatedAt: DateTime.makeUnsafe("2026-12-30T10:01:00.000Z"),
      };
      const events = yield* Queue.unbounded<unknown>();
      const round2Seen = yield* Deferred.make<void>();
      const layer = RoomService.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(RoomStore, {
              ...store,
              setObserverSequence: (sequence) =>
                store
                  .setObserverSequence(sequence)
                  .pipe(
                    Effect.tap(() =>
                      sequence === 5 ? Deferred.succeed(round2Seen, undefined) : Effect.void,
                    ),
                  ),
            }),
            BoardService.layer.pipe(Layer.provide(BoardStore.layerFromPath(path))),
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(ENV_ID),
            } as never),
            Layer.succeed(ThreadManagement.ThreadManagementService, {
              getThreadRecords: (id: ThreadId) =>
                Effect.succeed({
                  thread: {
                    id,
                    projectId: REPO_A,
                    worktreePath: null,
                    deletedAt: null,
                    title: String(id),
                    lineage: {
                      parentThreadId: null,
                      rootThreadId: id,
                      relationshipToParent: null,
                    },
                  },
                  runs: [],
                  providerThreads: [],
                  providerTurns: [],
                  turnItems: [],
                  runtimeRequests: [],
                  subagents: id === source ? [baseChild] : [],
                }),
              dispatch: () => Effect.void,
              sendToThread: () => Effect.succeed({ delivery: "started" }),
            } as never),
            Layer.succeed(ProjectService.ProjectService, {
              getById: () =>
                Effect.succeedSome({
                  id: REPO_A,
                  title: "Host",
                  workspaceRoot: dir,
                }),
            } as never),
            Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
            Layer.succeed(ThreadLaunchService, {} as never),
            Layer.succeed(EventSink.EventSinkV2, {
              latestSequence: () => Effect.succeed(1),
              stream: () => Stream.fromQueue(events),
            } as never),
            Layer.succeed(SecureRandom.SecureRandom, {
              uuidV4: () => Effect.succeed("director-legacy-test"),
            } as never),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* RoomService.RoomService;
        const board = yield* TaskboardService;
        const { room } = yield* service.createRoom({
          threadId: source,
          title: "LegacyPeer",
          whiteboard: "goal",
        });
        const { task } = yield* board.create({ title: "legacy-task" });
        yield* board.claim({ id: task.id, threadId: source, envId: ENV_ID });
        yield* service.updateSeat({
          roomId: room.id,
          seatId: room.leadSeatId,
          takeover: {
            expectedThreadId: source,
            expectedDirectoryVersion: room.directoryVersion,
            threadId: next,
          },
        });
        const firstKey = kind === "legacy" ? "2026-12-30T10:01:00.000Z" : ":" + kind + ":first";
        const secondKey = kind === "legacy" ? "2026-12-30T10:05:00.000Z" : ":" + kind + ":second";
        const initial = db
          .prepare("SELECT id FROM project_room_entries WHERE id LIKE 'director-question:%'")
          .all();
        expect(initial).toHaveLength(1);
        expect(String(initial[0]?.id)).toContain(firstKey);
        yield* service.startObserver();
        const round1 = baseChild;
        const round2 = {
          ...baseChild,
          remoteChild: {
            ...baseChild.remoteChild,
            ...(kind === "legacy" ? {} : { pendingRequests: [{ kind, requestId: "second" }] }),
          },
          updatedAt: DateTime.makeUnsafe("2026-12-30T10:05:00.000Z"),
        };
        for (const [sequence, payload] of [
          [2, round1],
          [3, round1],
          [4, round2],
          [5, round2],
        ] as const) {
          yield* Queue.offer(events, {
            sequence,
            event: { type: "subagent.updated", threadId: source, payload },
          });
        }
        yield* Deferred.await(round2Seen);
        const questions = db
          .prepare(
            "SELECT id, visibility, text FROM project_room_entries WHERE id LIKE 'director-question:%' ORDER BY id",
          )
          .all();
        expect(questions).toHaveLength(2);
        expect(String(questions[0]?.id)).toContain(firstKey);
        expect(String(questions[1]?.id)).toContain(secondKey);
        expect(questions.every((q) => q.visibility === "private")).toBe(true);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
);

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

      // Worker context is directed even for public posts. History remains readable.
      const prepare = () =>
        prepareRoomDeltaForProviderTurn({ roomStore: store, threadId: advisor.threadId });
      const initial = yield* prepare();
      if (initial) yield* initial.commit;
      const post = (text: string, toHandles: string[]) =>
        store.appendEntry({
          roomId: room.id,
          kind: "agent_post",
          fromSeatId: lead.seatId,
          fromHandle: lead.handle,
          toHandles,
          wokenHandles: [],
          visibility: "room",
          text,
          now: NOW,
        });
      yield* post("check this patch", ["ReVieWer"]);
      for (let i = 0; i < 100; i++) yield* post("other work " + i, ["writer"]);
      const refused = yield* prepare();
      expect(refused?.context).toContain("check this patch");
      expect(refused?.context).not.toContain("other work");
      const retry = yield* prepare();
      expect(retry?.context).toEqual(refused?.context);
      yield* retry!.commit;
      yield* post("broadcast", []);
      expect(yield* prepare()).toBeNull();
      expect((yield* store.listEntries({ roomId: room.id, latest: true, limit: 1 }))[0]?.text).toBe(
        "broadcast",
      );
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
      for (let idx = 0; idx < 12; idx++) {
        yield* store.appendEntry({
          roomId: room.id,
          kind: "agent_post",
          fromHandle: "other",
          toHandles: idx === 0 ? ["someone-else"] : [],
          wokenHandles: [],
          visibility: idx === 0 ? "private" : "room",
          text: idx === 0 ? "private message" : `第 ${idx + 1} 条长消息内容 `.repeat(10),
          now: NOW,
        });
      }
      for (const kind of ["system", "owner_message", "agent_post"] as const) {
        yield* store.appendEntry({
          roomId: room.id,
          kind,
          fromHandle: seatA.handle,
          toHandles: ["someone-else"],
          wokenHandles: [],
          visibility: "private",
          text: kind,
          now: NOW,
        });
      }
      expect(
        (yield* store.listEntries({ roomId: room.id, fromSeatId: seatA.seatId })).map(
          (entry) => entry.id,
        ),
      ).toEqual([first!.id]);
      const { entries: visible, totalVisibleCount } = yield* store.getUnreadWindowForSeat({
        roomId: room.id,
        seat: seatA,
        limit: 12,
      });
      expect(totalVisibleCount).toBe(12);
      const cursor = yield* store.getLatestSeq(room.id);
      for (const [kind, fromHandle] of [
        ["owner_message", "owner"],
        ["system", "system"],
        ["agent_post", "Owner"],
        ["agent_post", seatA.handle],
        ["watermark", "system"],
        ["lead_feed", "lead"],
      ] as const) {
        yield* store.appendEntry({
          roomId: room.id,
          kind,
          fromHandle,
          toHandles: [],
          wokenHandles: [],
          visibility: "room",
          text: kind,
          now: NOW,
        });
      }
      expect(
        (yield* store.ownerUnreadWindow({ roomId: room.id, ownerLastReadSeq: cursor }))
          .ownerUnreadCount,
      ).toBe(2);

      expect(visible).toHaveLength(12);
      expect(visible.at(-1)?.text).toBe("agent_post");
      expect(
        visible.some(
          (entry) =>
            entry.fromSeatId === seatA.seatId ||
            entry.kind === "system" ||
            entry.kind === "owner_message",
        ),
      ).toBe(false);
      expect(visible.map((entry) => entry.text)).not.toContain("private message");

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
      const start = yield* store.getLatestSeq(room.id);
      const sameRun = {
        roomId: room.id,
        fromSeatId: seatA.seatId,
        fromHandle: seatA.handle,
        toHandles: [],
        wokenHandles: [],
        visibility: "room" as const,
        sourceThreadId: seatA.threadId,
        sourceRunId: RunId.make("run:posted"),
        now: NOW,
      };
      yield* store.appendEntry({ ...sameRun, kind: "agent_post", text: "Posted" });
      const afterPost = yield* store.getLatestSeq(room.id);
      yield* store.appendTurnSummaryOnce({ ...sameRun, runStatus: "completed", text: "Automatic" });
      expect(
        yield* store.ownerUnreadWindow({ roomId: room.id, ownerLastReadSeq: afterPost }),
      ).toEqual({ ownerUnreadCount: 0 });
      yield* store.appendEntry({
        ...sameRun,
        kind: "turn_summary",
        sourceThreadId: ThreadId.make("another"),
        fromSeatId: null,
        fromHandle: "another",
        text: "Other seat",
      });
      yield* store.appendEntry({
        ...sameRun,
        kind: "turn_summary",
        sourceRunId: RunId.make("run:other"),
        text: "Other run",
      });
      const timeline = projectRoomTimeline(
        yield* store.listEntries({ roomId: room.id, afterSeq: start }),
      );
      expect(timeline.map((item) => item.text)).toEqual(["Posted", "Other seat", "Other run"]);
      for (const read of [start, afterPost, timeline.at(-1)!.seq]) {
        const visible = timeline.filter(
          (item) => firstRoomUnread([item], read, item.seq) !== undefined,
        );
        expect(yield* store.ownerUnreadWindow({ roomId: room.id, ownerLastReadSeq: read })).toEqual(
          { ownerUnreadCount: visible.length, ownerFirstUnreadSeq: visible[0]?.seq },
        );
      }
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
      const previous = yield* store.listEntries({
        roomId: room.id,
        beforeSeq: latestPage[0]!.seq,
        limit: 3,
      });
      expect(previous.map((entry) => entry.text)).toEqual(["msg-18", "msg-19", "msg-20"]);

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

      // A former Director remains reserved while its room can receive old results.
      yield* store.transferDirector({
        roomId: r1.room.id,
        seatId: r1.lead.seatId,
        environmentId: ENV_ID,
        expectedThreadId: sharedThread,
        expectedDirectoryVersion: r1.room.directoryVersion,
        threadId: ThreadId.make("thread:new-lead"),
        title: "Successor",
        joinedEventSequence: 1,
        now: NOW,
      });
      const former = {
        handle: RoomHandle.make("former"),
        name: "Former",
        responsibility: "",
        environmentId: ENV_ID,
        threadId: sharedThread,
        letCook: false,
      };
      expect(
        (yield* Effect.flip(
          store.createRoomWithLead({
            projectId: REPO_A,
            title: "Invalid",
            whiteboard: "",
            rules: "",
            wakePolicy: "bench_only",
            hopBudgetPerHumanTurn: 2,
            leadSeat: former,
            now: NOW,
          }),
        )).code,
      ).toBe("conflict");
      expect(
        (yield* Effect.flip(
          store.addSeat({
            ...former,
            roomId: r1.room.id,
            role: "seat",
            targetProjectId: REPO_A,
            workspaceMode: "local",
            lastSeenSeq: 0,
            now: NOW,
          }),
        )).code,
      ).toBe("conflict");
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
                getThreadRecords: (
                  id: ThreadId,
                  fields: readonly string[],
                  filter?: {
                    turnItemRunIds?: readonly RunId[];
                    turnItemStatuses?: readonly string[];
                  },
                ) => {
                  const rec = threadRecords.get(id) ?? {
                    thread: makeThread(id, "approval-required", "plan"),
                    runs: [],
                    providerThreads: [],
                    turnItems: [],
                    runtimeRequests: [],
                  };
                  if (!fields.includes("turnItems")) return Effect.succeed(rec);
                  const { turnItemRunIds, turnItemStatuses } = filter ?? {};
                  expect(turnItemRunIds ?? turnItemStatuses).toBeDefined();
                  return Effect.succeed({
                    ...rec,
                    turnItems: rec.turnItems.filter(
                      (item: { runId: RunId; status: string }) =>
                        (!turnItemRunIds || turnItemRunIds.includes(item.runId)) &&
                        (!turnItemStatuses || turnItemStatuses.includes(item.status)),
                    ),
                  });
                },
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
          expect(snapBefore.seats.find((s) => s.handle === "advisor")).toMatchObject({
            state: "working",
            waitingOnChildren: true,
            activeSubagentCount: 1,
            activeSubagents: [{ id: "bg-1", role: "background_task" }],
          });
          expect((yield* service.listRooms({})).rooms[0]).toMatchObject({
            workingCount: 1,
            activeSubagentCount: 1,
            waitingOnChildrenCount: 1,
          });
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
          // The provider is clear, but an older run still owns a live subagent.
          const earlier = {
            id: "ti:earlier",
            runId: RunId.make("run:older"),
            type: "subagent",
            status: "running",
          };
          advisorRecord.turnItems.push(earlier);
          const pendingDone = yield* Deferred.make<void>();
          const pendingSeq = (advisorAfter.joinedEventSequence ?? 0) + 4;
          observerMilestone = { target: pendingSeq, done: pendingDone };
          yield* PubSub.publish(eventPubSub, {
            sequence: pendingSeq,
            event: {
              type: "run.updated",
              threadId: advisorThread,
              payload: { id: runBgId, ordinal: 1, status: "completed" },
            },
          });
          yield* Deferred.await(pendingDone);
          // Recording the completed turn is independent of waking the lead.
          expect(
            (yield* store.listEntries({ roomId }))
              .filter((e) => e.kind === "turn_summary")
              .map((e) => e.sourceRunId),
          ).toEqual([runBgId]);
          earlier.status = "completed";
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
          const childThread = ThreadId.make("thread:child");
          const work = {
            id: "child-job",
            threadId: advisorThread,
            runId: runBgId,
            childThreadId: childThread,
            origin: "app_owned",
            status: "running",
            result: null,
            startedAt: DateTime.makeUnsafe(NOW),
            prompt: "PRIVATE_PROMPT",
          };
          const native = { ...work, id: "native", childThreadId: null, origin: "provider_native" };
          const remote = {
            ...work,
            id: "remote",
            childThreadId: null,
            remoteChild: { environmentId: "env:peer", threadId: "child-remote" },
          };
          advisorRecord.subagents = [work, native, remote];
          advisorRecord.turnItems.push({
            ...work,
            id: "item",
            type: "subagent",
            subagentId: work.id,
          });
          const task = {
            thread: {
              ...makeThread(childThread, "full-access", "default"),
              lineage: {
                relationshipToParent: "subagent",
                parentThreadId: advisorThread,
                rootThreadId: advisorThread,
              },
            },
            runs: [{ id: "child-run", ordinal: 1, status: "running" }],
            runtimeRequests: [] as { id: string; status: string; kind: string }[],
            providerThreads: [],
            turnItems: [
              {
                type: "command_execution",
                runId: "child-run",
                status: "running",
                input: "PRIVATE_COMMAND",
                output: "PRIVATE_OUTPUT",
              },
            ],
          };
          threadRecords.set(childThread, task);
          const emit = Effect.fnUntraced(function* (
            threadId: ThreadId,
            type: string,
            payload: unknown,
          ) {
            const done = yield* Deferred.make<void>();
            observerMilestone = { target: ++eventSeq, done };
            yield* PubSub.publish(eventPubSub, {
              sequence: eventSeq,
              event: { type, threadId, payload },
            });
            yield* Deferred.await(done);
          });
          const beforeCalls = sentCalls.length;
          for (const child of [work, native, remote, work])
            yield* emit(advisorThread, "subagent.updated", child);
          yield* TestClock.adjust("400 millis");
          const activity = (yield* service.getRoom({ roomId })).seats.find(
            (seat) => seat.handle === "advisor",
          );
          expect(activity).toMatchObject({
            state: "working",
            waitingOnChildren: true,
            activeStartedAt: NOW,
            activeSubagentCount: 3,
          });
          expect(activity?.activeSubagents?.[0]?.stepSummary).toBe("正在执行命令");
          expect(JSON.stringify(activity)).not.toContain("PRIVATE_");
          expect((yield* service.listRooms({})).rooms[0]).toMatchObject({
            workingCount: 1,
            activeSubagentCount: 3,
          });
          const ready = yield* Deferred.make<void>();
          const update = yield* service.subscribe({ roomId }).pipe(
            Stream.tap((event) =>
              event.type === "snapshot" ? Deferred.succeed(ready, undefined) : Effect.void,
            ),
            Stream.drop(1),
            Stream.runHead,
            Effect.forkChild,
          );
          yield* Deferred.await(ready);
          task.turnItems[0]!.type = "file_search";
          yield* emit(childThread, "turn-item.updated", task.turnItems[0]);
          yield* TestClock.adjust("400 millis");
          const pushed = yield* Fiber.join(update);
          expect(
            pushed._tag === "Some" &&
              pushed.value.detail?.seats.find((seat) => seat.handle === "advisor")
                ?.activeSubagents?.[0]?.stepSummary,
          ).toBe("正在检索文件");
          task.runtimeRequests.push({ id: "req", status: "pending", kind: "command" });
          yield* emit(childThread, "runtime-request.updated", task.runtimeRequests[0]);
          yield* TestClock.adjust("400 millis");
          expect((yield* service.listRooms({})).rooms[0]).toMatchObject({
            attentionCount: 1,
            workingCount: 1,
          });
          expect(
            (yield* service.getRoom({ roomId })).seats.find((seat) => seat.handle === "advisor")
              ?.state,
          ).toBe("waiting_owner");
          advisorRecord.subagents = [work, native, remote].map((agent) => ({
            ...agent,
            status: "completed",
          }));
          advisorRecord.turnItems.pop();
          for (const status of ["completed", "completed", "failed", "failed"])
            yield* emit(advisorThread, "subagent.updated", {
              ...work,
              status,
              result: "PRIVATE_RESULT",
            });
          const after = yield* service.getRoom({ roomId });
          const milestones = after.entries.filter(isRoomMilestone);
          expect(milestones).toHaveLength(4);
          expect(milestones.some((entry) => entry.text.includes("全部结束"))).toBe(true);
          expect(
            milestones.every(
              (entry) =>
                entry.injectToDelta === false &&
                entry.wokenHandles.length === 0 &&
                !entry.text.includes("PRIVATE_"),
            ),
          ).toBe(true);
          advisorRecord.subagents = Array.from({ length: 25 }, (_, i) => ({
            ...native,
            id: "job-" + i,
          }));
          const many = (yield* service.getRoom({ roomId })).seats.find(
            (seat) => seat.handle === "advisor",
          );
          expect(many?.activeSubagentCount).toBe(25);
          expect(many?.activeSubagents).toHaveLength(20);
          const leadRecord = threadRecords.get(leadThread)!;
          const replyRun = RunId.make("run:reply");
          leadRecord.runs.push({
            id: replyRun,
            ordinal: 2,
            status: "running",
            startedAt: DateTime.makeUnsafe(NOW),
          });
          leadRecord.turnItems.push({
            id: "reply",
            type: "assistant_message",
            runId: replyRun,
            messageId: "msg:reply",
            status: "running",
            text: "PRIVATE_DRAFT",
          });
          const liveLead = (yield* service.getRoom({ roomId })).seats.find(
            (seat) => seat.threadId === leadThread,
          );
          expect(liveLead).toMatchObject({
            activeRunId: replyRun,
            activeMessageId: "msg:reply",
            activeStepSummary: "正在回复",
          });
          expect(JSON.stringify(liveLead)).not.toContain("PRIVATE_DRAFT");
          const explicit = yield* service.agentPost({
            roomId,
            callerThreadId: leadThread,
            text: "posted",
            wakeMode: "none",
          });
          expect(explicit.entry).toMatchObject({
            sourceEnvironmentId: ENV_ID,
            sourceRunId: replyRun,
          });
          expect(sentCalls).toHaveLength(beforeCalls);
          expect(after.entries.filter((e) => e.kind === "turn_summary")).toHaveLength(1);
          expect(
            (yield* store.getUnreadWindowForSeat({
              roomId,
              seat: peerSeat,
              limit: 100,
            })).entries.some(isRoomMilestone),
          ).toBe(false);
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
                  new PeerLinkError({ reason: "unreachable", message: "remote offline" }),
                ),
        } as never);

        let remoteWaiting = false;
        let remoteApproval = false;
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
                  status: remoteWaiting ? "waiting" : "idle",
                  pendingBackgroundTasks: remoteWaiting
                    ? [{ taskId: "remote-task", kind: "subagent" }]
                    : [],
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
                milestones: remoteWaiting ? [{ runId: "remote-batch", phase: "started" }] : [],
                pendingRequests: remoteApproval
                  ? [{ requestId: "approval", kind: "approval", title: "Approve" }]
                  : [],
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
          const capsule = buildHandoffCapsuleV2({
            room: created.room,
            seat: leadSeat,
            card: deriveFallbackSeatHandoffCard({
              seat: leadSeat,
              entries: created.entries,
              generation: 1,
              now: NOW,
            }),
            note: "A".repeat(3_000),
          });
          expect(Buffer.byteLength(capsule)).toBeLessThanOrEqual(ROOM_HANDOFF_CAPSULE_MAX_CHARS);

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

          remoteWaiting = true;
          const remoteView = Effect.map(service.getRoom({ roomId }), (snapshot) =>
            snapshot.seats.find((s) => s.seatId === remoteSeat.seatId),
          );
          expect(yield* remoteView).toMatchObject({
            state: "working",
            waitingOnChildren: true,
            activeSubagentCount: 1,
          });
          remoteApproval = true;
          expect(yield* remoteView).toMatchObject({
            state: "waiting_owner",
            pendingRequestCount: 1,
          });
          expect((yield* store.listEntries({ roomId })).filter(isRoomMilestone)).toHaveLength(1);
          remoteWaiting = remoteApproval = false;
          expect(yield* remoteView).toMatchObject({ state: "idle", pendingRequestCount: 0 });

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

      const localReceipts = new Map<string, string>();
      const sentLocal: Array<{ threadId: ThreadId; text: string; freshContext?: boolean }> = [];
      const peerCalls: Array<{
        tool: string;
        limits: PeerMcpClient.PeerCallLimits;
        arguments: Record<string, unknown>;
      }> = [];
      const attachmentsDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "room-upload-"));
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(attachmentsDir, { recursive: true })),
      );
      const received: string[] = [];
      let duringUpload: Effect.Effect<void> = Effect.void;
      let failAt = 2;
      let failOwnerSend = false;
      const followup = yield* Deferred.make<void>();
      let uploadStarted = yield* Deferred.make<void>();
      let resumeUpload = yield* Deferred.make<void>();
      let slow = false;
      const acceptedUploads = new Set<string>();
      let supportsMode = false;
      const http = HttpClient.HttpClient.of({
        execute: (req: HttpClientRequest.HttpClientRequest) =>
          Effect.gen(function* () {
            if (req.body._tag !== "Stream") throw new Error("expected a streaming POST");
            if (slow) {
              yield* Deferred.succeed(uploadStarted, undefined);
              yield* Deferred.await(resumeUpload);
            }
            received.push(
              Buffer.concat(yield* Stream.runCollect(Stream.orDie(req.body.stream))).toString(),
            );
            yield* duringUpload;
            return { status: received.length === failAt ? 500 : 204, text: Effect.succeed("") };
          }),
      } as never);
      const acceptedRemoteIds = new Set<string>();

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
          worktreePath: null,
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

      let pairingId = "original";
      let linkFailure: PeerLinkError["reason"] = "unreachable";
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
                pairingId,
                link: { environmentId: ENV_B, label: "Host B" },
                url: "http://host-b.test",
                token: "tok",
                capabilities: {},
              })
            : Effect.fail(new PeerLinkError({ reason: linkFailure, message: "Host B offline" })),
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
              if (failRemoteRead)
                return yield* new ProjectRoomError({
                  code: "orchestration_error",
                  message: "unreachable",
                });
              return {
                threadId: input.arguments.threadId,
                activeProviderThreadId: remoteContextUsage?.providerThreadId ?? "pt:b1",
                pendingRequests: remotePendingRequests,
                contextUsage: remoteContextUsage,
                completedRuns: remoteCompletedRuns,
                trackedRun:
                  acceptedUploads.has(input.arguments.clientRequestId) ||
                  acceptedRemoteIds.has(input.arguments.clientRequestId)
                    ? { runId: "run:confirmed", status: "queued", providerThreadId: "pt:b2" }
                    : input.arguments.trackedRunId !== undefined
                      ? {
                          runId: input.arguments.trackedRunId,
                          status: remoteTrackedStatus,
                          providerThreadId: "pt:b2",
                        }
                      : null,
              };
            }
            if (input.tool === "t3_attachment_prepare_upload")
              return {
                attachmentId: createPendingAttachmentId(),
                relativeUrl: "/api/attachments/upload/test",
                expiresAt: 9999999999999,
                supportsMode,
              };
            if (input.tool === "t3_thread_send_attachments") {
              const id = String(input.arguments.clientRequestId);
              if (id === "denied")
                return yield* new OrchestratorMcpFailure({
                  code: "capability_denied",
                  message: "Denied",
                });
              if (!acceptedUploads.has(id)) {
                acceptedUploads.add(id);
                if (id === "files")
                  return yield* Object.assign(
                    new OrchestratorMcpFailure({
                      code: "invalid_request",
                      message: "Internal error",
                    }),
                    { outcomeUnknown: true },
                  );
                return yield* new ProjectRoomError({
                  code: "orchestration_error",
                  message: "response timed out",
                });
              }
              return { runId: "run:attachment", status: "queued" };
            }
            if (input.tool === "t3_thread_send") {
              if (failOwnerSend)
                return yield* new ProjectRoomError({
                  code: "orchestration_error",
                  message: "result unknown",
                });
              if (input.arguments.message === "fifo-second")
                yield* Deferred.succeed(followup, undefined);
              if (input.arguments.message === "accepted before timeout") {
                const id = String(input.arguments.clientRequestId);
                if (!acceptedRemoteIds.has(id)) {
                  acceptedRemoteIds.add(id);
                  return yield* new ProjectRoomError({
                    code: "orchestration_error",
                    message: "response timed out",
                  });
                }
              }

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
            NodeFileSystem.layer,
            Layer.succeed(HttpClient.HttpClient, http),
            Layer.succeed(ServerConfig.ServerConfig, { attachmentsDir } as never),
            Layer.succeed(RoomStore, hostA.store),
            Layer.succeed(TaskboardService, {
              subscribe: () =>
                Stream.succeed({
                  tasks: [96, 97, 98].map((id) => ({
                    id,
                    currentThreadId: LEAD_A,
                    updatedAt: "",
                    status: "doing",
                  })),
                }),
              get: ({ id }: { id: number }) =>
                Effect.succeed({
                  task: { id, currentThreadId: LEAD_A, status: "doing" },
                  events: [{ kind: "claim", threadId: LEAD_A, envId: id === 97 ? ENV_B : ENV_A }],
                }),
            } as never),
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
                  if (input.text === "restore-failure")
                    return yield* new ThreadManagement.ThreadManagementWorktreeRestoreError({
                      threadId: input.threadId,
                      cause: new Error("restore"),
                    });
                  if (localSendEnteredDeferred !== null) {
                    yield* Deferred.succeed(localSendEnteredDeferred, undefined);
                  }
                  if (blockLocalSendDeferred !== null) {
                    yield* Deferred.await(blockLocalSendDeferred);
                  }
                  if (input.commandId === "archived-local")
                    return yield* new ThreadManagement.ThreadManagementThreadArchivedError({
                      threadId: input.threadId,
                    });
                  if (input.commandId === "readback" && !localReceipts.has(input.commandId)) {
                    localReceipts.set(input.commandId, input.attachments[0].id);
                    return yield* new ThreadManagement.ThreadManagementDurableRunProjectionError({
                      threadId: input.threadId,
                      messageId: input.messageId,
                    });
                  }
                  if (localReceipts.has(input.commandId))
                    return { delivery: "queued", run: { id: "run:accepted" } };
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
        const sharedPost = { roomId, callerThreadId: SHARED_THREAD_ID, text: "device scoped" };
        expect(
          Exit.isFailure(
            yield* Effect.exit(service.agentPost({ ...sharedPost, callerEnvironmentId: ENV_A })),
          ),
        ).toBe(true);
        const remotePost = yield* service.agentPost({ ...sharedPost, callerEnvironmentId: ENV_B });
        expect(remotePost.entry.fromSeatId).toBe(seatB.seatId);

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

        const assignment = { taskboardTaskId: 96, acceptance: "attach verification" };
        const send = {
          roomId,
          callerThreadId: LEAD_A,
          targetHandle: "remote-b",
          text: "verify build",
          assignment,
        };
        const beforeBrief = peerCalls.filter((c) => c.tool === "t3_thread_send").length;
        for (const invalid of [
          { ...send, visibility: "room" as const },
          { ...send, assignment: { ...assignment, taskboardTaskId: 97 } },
          {
            ...send,
            callerThreadId: SHARED_THREAD_ID,
            callerEnvironmentId: ENV_B,
            targetHandle: "lead",
          },
        ])
          expect((yield* Effect.flip(service.agentSendSeat(invalid))).code).toBe("policy_blocked");
        expect(
          (yield* Effect.flip(
            service.agentSendSeat({
              ...send,
              assignment: { ...assignment, taskboardRevision: 999 },
            }),
          )).code,
        ).toBe("conflict");
        const assigned = yield* service.agentSendSeat(send);
        expect(assigned.targetEnvironmentId).toBe(ENV_B);
        expect(assigned.entry.visibility).toBe("private");
        expect(assigned.entry.injectToDelta).toBe(false);
        const assignmentSends = peerCalls.filter((c) => c.tool === "t3_thread_send");
        expect(assignmentSends).toHaveLength(beforeBrief + 1);
        expect(assignmentSends.at(-1)?.arguments.message).toBe(assigned.entry.text);
        expect(assigned.entry.text).toContain("#96");
        expect(assigned.entry.text).toContain("attach verification");
        const attachments = (["image", "file"] as const).map((type) => {
          const id = createPendingAttachmentId();
          NodeFS.writeFileSync(
            NodePath.join(attachmentsDir, id + (type === "image" ? ".png" : ".bin")),
            type,
          );
          return {
            id,
            type,
            name: type,
            mimeType: type === "image" ? "image/png" : "application/octet-stream",
            sizeBytes: type.length,
          };
        });
        const direct = {
          roomId,
          seatId: seatB.seatId,
          attachments,
          text: "",
          clientRequestId: "files",
        };
        threadRecords.set(SHARED_THREAD_ID, { runs: [] });
        const localId = createPendingAttachmentId();
        const source = NodePath.join(attachmentsDir, localId + ".png");
        NodeFS.writeFileSync(source, "image");
        const localSend = {
          ...direct,
          seatId: leadSeat.seatId,
          clientRequestId: "readback",
          attachments: [{ ...attachments[0]!, id: localId }],
        };
        const archived = yield* Effect.flip(
          service.sendSeat({ ...localSend, clientRequestId: "archived-local" }),
        );
        expect(archived.attachmentFailure).toBe("thread_archived");
        expect(
          NodeFS.existsSync(source.replace(localId, localId.replace("pending-", "room-"))),
        ).toBe(false);
        const readback = yield* service.sendSeat(localSend);
        expect(readback.delivered).toBe(true);
        expect((yield* service.sendSeat(localSend)).entry?.id).toBe(readback.entry?.id);
        expect(localReceipts.size).toBe(1);
        expect(
          NodeFS.readFileSync(
            NodePath.join(attachmentsDir, localReceipts.get("readback") + ".png"),
            "utf8",
          ),
        ).toBe("image");
        const beforeInvalid = NodeFS.readdirSync(attachmentsDir);
        const invalid = {
          ...direct,
          seatId: leadSeat.seatId,
          attachments: [attachments[0]!, { ...attachments[1]!, id: createPendingAttachmentId() }],
        };
        expect((yield* Effect.flip(service.sendSeat(invalid))).attachmentFailure).toBe("missing");
        expect(NodeFS.readdirSync(attachmentsDir)).toEqual(beforeInvalid);
        expect(
          (yield* Effect.flip(service.sendSeat({ ...direct, clientRequestId: "upgrade" }))).message,
        ).toContain("upgrade");
        const receipts = () =>
          hostA.db
            .prepare("SELECT dispatched FROM project_room_deliveries WHERE room_id=?")
            .all(roomId);
        const links = () =>
          NodeFS.readdirSync(attachmentsDir).filter(
            (name) => name.startsWith("room-") && !name.startsWith(localReceipts.get("readback")!),
          );
        expect(receipts()).toEqual([]);
        expect(links()).toEqual([]);
        expect(received).toEqual([]);
        supportsMode = true;
        expect(
          (yield* Effect.flip(service.sendSeat({ ...direct, clientRequestId: "upload" }))).message,
        ).toContain("upload");
        expect(received).toEqual(["image", "file"]);
        expect(
          (yield* hostA.store.findEntryByClientRequestId(roomId, "upload"))?.failures?.[0],
        ).toMatchObject({ handle: "remote-b", names: ["image", "file"] });
        expect(peerCalls.some((c) => c.tool === "t3_thread_send_attachments")).toBe(false);
        expect(receipts()).toEqual([]);
        expect(links()).toEqual([]);
        failAt = 0;
        expect((yield* service.sendSeat(direct)).queued).toBe(true);
        expect(receipts()).toEqual([{ dispatched: 1 }]);
        expect(links()).toHaveLength(2);
        const restart = () =>
          Effect.map(Layer.build(Layer.fresh(testLayer)), (ctx) =>
            Context.get(ctx, RoomService.RoomService),
          );
        for (const a of attachments)
          NodeFS.unlinkSync(
            NodePath.join(attachmentsDir, a.id + (a.type === "image" ? ".png" : ".bin")),
          );
        hostA.db.exec(
          "CREATE TEMP TRIGGER fail_cleanup BEFORE DELETE ON project_room_deliveries BEGIN SELECT RAISE(ABORT,'lost cleanup'); END",
        );
        const interruptedRestart = yield* restart();
        expect((yield* interruptedRestart.sendSeat(direct)).queued).toBe(true);
        expect(
          (yield* hostA.store.findEntryByClientRequestId(roomId, "files"))?.queuedHandles,
        ).toEqual(["remote-b"]);
        expect(receipts()).toEqual([{ dispatched: 1 }]);
        hostA.db.exec("DROP TRIGGER fail_cleanup");
        pairingId = "replacement";
        const changed = yield* Effect.result(service.sendSeat(direct));
        expect(changed._tag === "Failure" && changed.failure.attachmentFailure).toBe(
          "pairing_changed",
        );
        pairingId = "original";
        const accepted = yield* restart();
        const [first, second] = yield* Effect.all(
          [accepted.sendSeat(direct), accepted.sendSeat(direct)],
          { concurrency: 2 },
        );
        expect(first.entry?.id).toBe(second.entry?.id);
        expect(receipts()).toEqual([]);
        const committed = yield* restart();
        expect((yield* committed.sendSeat(direct)).entry?.id).toBe(first.entry?.id);
        expect(receipts()).toEqual([]);
        expect(links()).toHaveLength(2);
        expect(first.entry?.artifactRefs?.map((a) => a.label)).toEqual(["image", "file"]);
        const sends = peerCalls.filter((c) => c.tool === "t3_thread_send_attachments");
        expect(sends.map((c) => [c.arguments.mode, c.arguments.clientRequestId])).toEqual([
          ["queue", "files"],
        ]);
        expect(sentLocal.length).toBe(localBefore);
        const deniedId = createPendingAttachmentId();
        NodeFS.writeFileSync(NodePath.join(attachmentsDir, deniedId + ".png"), "image");
        const denied = yield* Effect.flip(
          service.sendSeat({
            ...direct,
            clientRequestId: "denied",
            attachments: [{ ...attachments[0]!, id: deniedId }],
          }),
        );
        expect(denied.attachmentFailure).toBe("permission");
        expect(
          NodeFS.existsSync(
            NodePath.join(attachmentsDir, deniedId.replace("pending-", "room-") + ".png"),
          ),
        ).toBe(false);
        remoteOnline = false;
        for (const [reason, expected] of [
          ["expired", "pair_again"],
          ["unknown_link", "pair_again"],
          ["pairing_rejected", "pair_again"],
          ["incompatible", "upgrade"],
          ["disabled", "links_disabled"],
          ["self", "pair_again"],
          ["not_a_t3_environment", "pair_again"],
          ["storage", "link_settings"],
          ["unreachable", "offline"],
        ] as const) {
          linkFailure = reason;
          expect(
            (yield* Effect.flip(service.sendSeat({ ...direct, clientRequestId: reason })))
              .attachmentFailure,
          ).toBe(expected);
        }
        remoteOnline = true;
        const pendingId = createPendingAttachmentId();
        const sourcePath = NodePath.join(attachmentsDir, pendingId + ".png");
        NodeFS.writeFileSync(sourcePath, "image");
        const localUpload = {
          ...direct,
          seatId: leadSeat.seatId,
          clientRequestId: "persist-image",
          text: "persist image",
          attachments: [{ ...attachments[0]!, id: pendingId }],
        };
        sharedLocalWriteLockArbitrator.clear();
        threadRecords.set(SHARED_THREAD_ID, { runs: [] });
        const restoreFailure = yield* Effect.result(
          service.sendSeat({ ...localUpload, text: "restore-failure", clientRequestId: "restore" }),
        );
        expect(restoreFailure).toMatchObject({
          _tag: "Failure",
          failure: { deliveryFailed: true },
        });
        expect(receipts()).toEqual([]);
        expect(links()).toHaveLength(2);
        threadRecords.delete(SHARED_THREAD_ID);
        sharedLocalWriteLockArbitrator.acquire({
          environmentId: ENV_A,
          workspacePath: "/tmp/repo",
          roomId,
          seatId: seatB.seatId,
          threadId: SHARED_THREAD_ID,
          runId: null,
          nowMs: 0,
        });
        hostA.db.exec(
          "CREATE TEMP TRIGGER reject_queue BEFORE INSERT ON project_room_deliveries BEGIN SELECT RAISE(ABORT,'queue failed'); END",
        );
        yield* Effect.flip(service.sendSeat(localUpload));
        hostA.db.exec("DROP TRIGGER reject_queue");
        expect(links()).toHaveLength(2);
        expect(yield* hostA.store.findEntryByClientRequestId(roomId, "persist-image")).toBeNull();
        expect((yield* service.sendSeat(localUpload)).queued).toBe(true);
        const delayedId = createPendingAttachmentId();
        NodeFS.writeFileSync(NodePath.join(attachmentsDir, delayedId + ".png"), "image");
        const delayed = {
          ...localUpload,
          attachments: [{ ...attachments[0]!, id: delayedId }],
          text: "restore-failure",
          clientRequestId: "late-restore",
        };
        expect((yield* service.sendSeat(delayed)).queued).toBe(true);
        expect(links()).toHaveLength(4);
        NodeFS.unlinkSync(sourcePath);
        const persisted = (yield* hostA.store.listDeliveries())[0]!;
        expect(
          NodeFS.readFileSync(
            NodePath.join(attachmentsDir, JSON.parse(persisted.payload).attachments[0].id + ".png"),
            "utf8",
          ),
        ).toBe("image");
        sharedLocalWriteLockArbitrator.clear();
        threadRecords.set(SHARED_THREAD_ID, { runs: [] });
        const restored = yield* restart();
        yield* restored.startObserver();
        expect((yield* restored.sendSeat(localUpload)).delivered).toBe(true);
        expect((yield* Effect.flip(restored.sendSeat(delayed))).deliveryFailed).toBe(true);
        expect(links()).toHaveLength(3);
        expect(sentLocal.filter((c) => c.text === "persist image")).toHaveLength(1);
        expect(yield* hostA.store.listDeliveries()).toEqual([]);
        sharedLocalWriteLockArbitrator.clear();
        remoteOnline = false;
        expect(
          (yield* Effect.flip(service.sendSeat({ ...direct, clientRequestId: "offline" }))).message,
        ).toContain("offline");
        remoteOnline = true;
        expect(
          (yield* Effect.flip(
            service.sendSeat({
              ...direct,
              clientRequestId: "limit",
              attachments: Array(9).fill(attachments[0]),
            }),
          )).code,
        ).toBe("invalid_input");
        for (const batch of [[attachments[0]!], [attachments[1]!], attachments]) {
          const key = batch.map((a) => a.type).join("-");
          const message = {
            ...direct,
            attachments: batch,
            text: "with text",
            clientRequestId: key,
          };
          acceptedUploads.add(key);
          const remote = yield* service.sendSeat(message);
          expect(remote.entry?.artifactRefs?.map((a) => a.label)).toEqual(batch.map((a) => a.name));
          expect(remote.entry?.injectToDelta).toBe(false);
          const local = yield* service.sendSeat({
            ...message,
            seatId: leadSeat.seatId,
            clientRequestId: "local-" + key,
          });
          expect(local.entry?.artifactRefs?.map((a) => a.label)).toEqual(batch.map((a) => a.name));
        }
        const broadcast = {
          roomId,
          text: "mixed",
          toHandles: ["remote-b"],
          clientRequestId: "post-files",
          attachments,
        };
        const failed = yield* service.postUserMessage(broadcast);
        const historicalDigest = (prefix: string) =>
          Effect.promise(async () => {
            const request = JSON.stringify([
              ["post", "room", "1", "remote-b", seatB.seatId],
              "mixed",
              attachments.map((a) => [
                a.id.replace("pending-", prefix),
                a.name,
                a.mimeType,
                a.sizeBytes,
                a.type,
              ]),
            ]);
            return Buffer.from(
              await crypto.subtle.digest("SHA-256", new TextEncoder().encode(request)),
            ).toString("hex");
          });
        const legacyDigest = yield* historicalDigest("pending-");
        const stored = yield* hostA.store.findEntryByClientRequestId(roomId, "post-files");
        expect(stored?.requestDigest).toBe(legacyDigest);
        hostA.db
          .prepare(
            "UPDATE project_room_entries SET request_digest=? WHERE client_request_id='post-files'",
          )
          .run(legacyDigest);
        expect(
          peerCalls.filter((c) => c.tool === "t3_thread_send_attachments").at(-1)?.arguments.mode,
        ).toBe("queue");
        expect(failed.queuedHandles).toEqual(["remote-b"]);
        expect((yield* service.postUserMessage(broadcast)).wokenHandles).toEqual(["remote-b"]);
        const retainedDigest = yield* historicalDigest("room-");
        hostA.db
          .prepare(
            "UPDATE project_room_entries SET request_digest=? WHERE client_request_id='post-files'",
          )
          .run(retainedDigest);
        expect((yield* service.postUserMessage(broadcast)).entry.id).toBe(failed.entry.id);
        const decode = Schema.decodeUnknownEffect(ProjectRoomPostMessageInput);
        const trimmed = yield* service.postUserMessage({
          roomId,
          text: "hello",
          clientRequestId: "trim",
        });
        const replayTrim = yield* decode({ roomId, text: "  hello\n", clientRequestId: "trim" });
        expect(replayTrim.text).toBe("hello");
        expect((yield* service.postUserMessage(replayTrim)).entry.id).toBe(trimmed.entry.id);
        expect((yield* decode({ roomId, text: "   ", attachments })).text).toBe("");
        const post = {
          roomId,
          text: "retry",
          toHandles: ["lead", "remote-b"],
          clientRequestId: "retry-1",
        };
        remoteOnline = false;
        const partial = yield* service.postUserMessage(post);
        expect(partial.skippedHandles).toEqual(["remote-b"]);
        remoteOnline = true;
        expect(partial.queuedHandles).toEqual(["remote-b"]);
        for (const change of [
          { toHandles: ["lead"] },
          { text: "changed" },
          { visibility: "private" as const },
        ]) {
          const result = yield* Effect.flip(service.postUserMessage({ ...post, ...change }));
          expect(result.code).toBe("conflict");
        }
        const beforeRetry = sentLocal.length;
        const peerBeforeRetry = peerCalls.filter((c) => c.tool === "t3_thread_send").length;
        const retries = yield* Effect.all(
          [service.postUserMessage(post), service.postUserMessage(post)],
          { concurrency: "unbounded" },
        );
        const replay = yield* service.postUserMessage(post);
        expect(retries.map((r) => r.entry.id)).toEqual([partial.entry.id, partial.entry.id]);
        expect(replay.entry.id).toBe(partial.entry.id);
        expect(replay.wokenHandles).toEqual(["lead", "remote-b"]);
        expect(sentLocal.length).toBe(beforeRetry);
        expect(peerCalls.filter((c) => c.tool === "t3_thread_send")).toHaveLength(
          peerBeforeRetry + 1,
        );

        const lost = {
          ...post,
          text: "accepted before timeout",
          toHandles: ["remote-b"],
          clientRequestId: "lost",
        };
        const timeout = yield* service.postUserMessage(lost);
        expect(timeout.skippedHandles).toEqual(["remote-b"]);
        expect(timeout.unconfirmedHandles).toEqual(["remote-b"]);
        failRemoteRead = true;
        expect((yield* service.postUserMessage(lost)).skippedHandles).toEqual(["remote-b"]);
        failRemoteRead = false;
        expect(timeout.queuedHandles).toEqual(["remote-b"]);
        const confirmed = yield* service.postUserMessage(lost);
        expect(
          peerCalls.filter((c) => c.tool === "t3_thread_send" && c.arguments.message === lost.text),
        ).toHaveLength(1);
        expect(confirmed.entry.id).toBe(timeout.entry.id);
        expect(confirmed.wokenHandles).toEqual(["remote-b"]);
        expect([...acceptedRemoteIds]).toEqual([`room_post:${timeout.entry.id}:${seatB.seatId}`]);

        // A broadcast accepted on a pre-queue server has only its pairing receipt.
        const old = { ...lost, clientRequestId: "before-upgrade" };
        const beforeUpgrade = yield* service.postUserMessage(old);
        hostA.db
          .prepare("DELETE FROM project_room_deliveries WHERE entry_id=?")
          .run(beforeUpgrade.entry.id);
        hostA.db
          .prepare("UPDATE project_room_entries SET queued_handles_json='[]' WHERE id=?")
          .run(beforeUpgrade.entry.id);
        pairingId = "replacement";
        expect((yield* service.postUserMessage(old)).unconfirmedHandles).toEqual(["remote-b"]);
        pairingId = "original";
        expect((yield* service.postUserMessage(old)).wokenHandles).toEqual(["remote-b"]);
        expect(
          peerCalls.filter((c) => c.tool === "t3_thread_send" && c.arguments.message === lost.text),
        ).toHaveLength(2);

        // Legacy callers omit the key and peers need not echo one in the response.
        const legacy = { roomId, text: "legacy", toHandles: ["remote-b"] };
        const legacyFirst = yield* service.postUserMessage(legacy);
        const legacySecond = yield* service.postUserMessage(legacy);
        expect(legacyFirst.entry.id).not.toBe(legacySecond.entry.id);
        expect(legacySecond.wokenHandles).toEqual(["remote-b"]);
        expect(
          peerCalls
            .filter((call) => call.arguments.message === "legacy")
            .map((call) => call.arguments.clientRequestId),
        ).toEqual([
          `room_post:${legacyFirst.entry.id}:${seatB.seatId}`,
          `room_post:${legacySecond.entry.id}:${seatB.seatId}`,
        ]);

        failOwnerSend = true;
        const uncertain = { ...lost, clientRequestId: "uncertain", text: "uncertain" };
        expect((yield* service.postUserMessage(uncertain)).queuedHandles).toEqual(["remote-b"]);
        hostA.db.exec("UPDATE project_room_deliveries SET first_dispatch_ms=-600001,retry_at=0");
        failOwnerSend = false;
        expect((yield* service.postUserMessage(uncertain)).unconfirmedHandles).toEqual([
          "remote-b",
        ]);
        expect(
          (yield* service.postUserMessage({ ...uncertain, clientRequestId: "next" })).wokenHandles,
        ).toEqual(["remote-b"]);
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
        threadRecords.get(LEAD_A)!.subagents = [96, 98].map((id) => ({
          taskboardTaskId: id,
          taskboardEnvironmentId: ENV_A,
          remoteChild: { waitingForInput: id === 96 },
          status: id === 96 ? "running" : "completed",
          result: id === 96 ? null : "WORKER_PRIVATE_OUTPUT",
        }));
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
        const brief = sentLocal.at(-1)!.text;
        expect(brief).toContain("#96 doing 待答复");
        expect(brief).toContain("#98 doing 有回执");
        expect(brief).not.toContain("#97");
        expect(brief).not.toContain("WORKER_PRIVATE_OUTPUT");
        expect(Buffer.byteLength(brief)).toBeLessThanOrEqual(ROOM_HANDOFF_CAPSULE_MAX_CHARS);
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
        yield* service.resumeRoom({ roomId });
        const stoppedSend = {
          ...direct,
          clientRequestId: "stopped",
          attachments: attachments.slice(0, 1),
        };
        const commits = () =>
          peerCalls.filter((c) => c.tool === "t3_thread_send_attachments").length;
        const beforeStop = commits();
        duringUpload = service.stopRoom({ roomId }).pipe(Effect.orDie, Effect.asVoid);
        expect((yield* Effect.flip(service.sendSeat(stoppedSend))).message).toContain(
          "Room paused",
        );
        duringUpload = Effect.void;
        const beforePaused = received.length;
        expect((yield* Effect.flip(service.sendSeat(stoppedSend))).message).toContain(
          "Room paused",
        );
        expect(received).toHaveLength(beforePaused);
        expect(commits()).toBe(beforeStop);
        yield* service.resumeRoom({ roomId });
        let interrupted = { ...direct, clientRequestId: "archive-resume" };
        duringUpload = service
          .archiveRoom({ roomId, archived: true })
          .pipe(
            Effect.andThen(service.archiveRoom({ roomId, archived: false })),
            Effect.orDie,
            Effect.asVoid,
          );
        expect((yield* Effect.flip(service.sendSeat(interrupted))).attachmentFailure).toBe(
          "archived",
        );
        yield* service.archiveRoom({ roomId, archived: false });
        interrupted = { ...interrupted, clientRequestId: "pause-resume" };
        duringUpload = service
          .pauseRoom({ roomId })
          .pipe(Effect.andThen(service.resumeRoom({ roomId })), Effect.orDie, Effect.asVoid);
        expect((yield* Effect.flip(service.sendSeat(interrupted))).attachmentFailure).toBe(
          "paused",
        );
        interrupted = { ...interrupted, clientRequestId: "stop-resume" };
        const beforeBytes = received.length;
        duringUpload = service
          .stopRoom({ roomId })
          .pipe(Effect.andThen(service.resumeRoom({ roomId })), Effect.orDie, Effect.asVoid);
        const stoppedCopies = yield* Effect.forEach(
          [interrupted, interrupted],
          (request) => Effect.flip(service.sendSeat(request)),
          { concurrency: 2 },
        );
        expect(stoppedCopies.map((error) => error.attachmentFailure)).toEqual(["paused", "paused"]);
        expect(received.length - beforeBytes).toBe(1);
        expect(commits()).toBe(beforeStop);
        duringUpload = Effect.void;
        interrupted = { ...interrupted, clientRequestId: "resume-send" };
        acceptedUploads.add("resume-send");
        yield* service.sendSeat(interrupted);
        yield* service.sendSeat(interrupted);
        expect(commits()).toBe(beforeStop + 1);
        const expiring = createPendingAttachmentId();
        const original = NodePath.join(attachmentsDir, expiring + ".png");
        NodeFS.writeFileSync(original, "image");
        duringUpload = Effect.sync(() => NodeFS.unlinkSync(original));
        acceptedUploads.add("expiry");
        const expired = yield* service.sendSeat({
          ...direct,
          clientRequestId: "expiry",
          attachments: [{ ...attachments[0]!, id: expiring }],
        });
        expect(expired.entry?.artifactRefs?.[0]?.attachmentId).toBe(
          expiring.replace("pending-", "room-"),
        );
        duringUpload = Effect.void;
        expect(
          g2Snap.entries.some(
            (e) => e.kind === "watermark" && e.fromHandle === "lead" && e.text.includes("G2"),
          ),
        ).toBe(false);
        yield* service.resumeRoom({ roomId });
        slow = true;
        acceptedUploads.add("fifo-first");
        for (const [index, seat] of [seatB, leadSeat].entries()) {
          const key = index === 0 ? "fifo-first" : "startup-local";
          yield* hostA.store.appendEntry({
            roomId,
            kind: "owner_message",
            fromHandle: "owner",
            toHandles: [seat.handle],
            wokenHandles: [],
            visibility: "private",
            text: key,
            now: NOW,
            sourceThreadId: seat.threadId,
            deliveries: [
              {
                seatId: seat.seatId,
                threadId: seat.threadId,
                environmentId: seat.environmentId,
                handle: seat.handle,
                mode: "queue",
                commandId: CommandId.make(key),
                messageId: MessageId.make(key + ":msg"),
                text: key,
                attachments:
                  index === 0
                    ? [{ ...attachments[0]!, id: attachments[0]!.id.replace("pending-", "room-") }]
                    : [],
              },
            ],
          });
        }
        const recovering = yield* restart();
        yield* recovering.startObserver();
        yield* Deferred.await(uploadStarted);
        expect(sentLocal.some((c) => c.text === "startup-local")).toBe(true);
        expect(
          (yield* recovering.sendSeat({
            ...direct,
            attachments: [],
            text: "fifo-second",
            clientRequestId: "fifo-second",
          })).queued,
        ).toBe(true);
        expect(peerCalls.some((c) => c.arguments.message === "fifo-second")).toBe(false);
        yield* Deferred.succeed(resumeUpload, undefined);
        yield* Deferred.await(followup);
        expect(
          peerCalls
            .filter((c) => String(c.arguments.message).startsWith("fifo-"))
            .map((c) => c.arguments.message),
        ).toEqual(["fifo-first", "fifo-second"]);
        uploadStarted = yield* Deferred.make<void>();
        resumeUpload = yield* Deferred.make<void>();
        const count = peerCalls.filter((c) => c.tool === "t3_thread_send_attachments").length;
        const inFlight = yield* Effect.forkChild(
          Effect.result(service.sendSeat({ ...direct, clientRequestId: "removed-upload" })),
        );
        yield* Deferred.await(uploadStarted);
        expect(
          (yield* service.sendSeat({
            ...direct,
            clientRequestId: "behind",
            attachments: [],
            text: "later",
          })).queued,
        ).toBe(true);
        expect(
          (yield* service.sendSeat({ roomId, seatId: leadSeat.seatId, text: "fast" })).delivered,
        ).toBe(true);
        yield* service.removeSeat({ roomId, seatId: seatB.seatId });
        yield* Deferred.succeed(resumeUpload, undefined);
        expect((yield* Fiber.join(inFlight))._tag).toBe("Failure");
        expect(peerCalls.filter((c) => c.tool === "t3_thread_send_attachments")).toHaveLength(
          count,
        );
        expect(
          (yield* hostA.store.findEntryByClientRequestId(roomId, "behind"))?.failedHandles,
        ).toEqual(["remote-b"]);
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

          // Only directed messages are injected. Preserve a real, relevant delta to
          // distinguish the earlier message from the clean handoff itself.
          yield* store.appendEntry({
            roomId,
            kind: "agent_post",
            fromHandle: "someone",
            toHandles: [seatA.handle],
            wokenHandles: [],
            visibility: "room",
            text: "check the assigned patch",
            now: NOW,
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
          expect(earlierMessageDelta?.context).toContain("check the assigned patch");
          expect(earlierMessageDelta?.context).not.toContain(
            "NOISY_HISTORICAL_CHAT_ENTRY_SHOULD_NOT_LEAK",
          );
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
        mode: string;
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

      let unreadable: ThreadId | undefined;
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
              getThreadRecords: (id: ThreadId) =>
                id === unreadable
                  ? Effect.fail(
                      new ProjectRoomError({ code: "orchestration_error", message: "read failed" }),
                    )
                  : Effect.succeed(threadRecords.get(id) ?? null),
              getThreadShell: (id: ThreadId) =>
                Effect.succeed(threadRecords.get(id)?.thread ?? null),
              sendToThread: (input: any) => {
                const runId = RunId.make(`run:adv-${++nextRunNum}`);
                sentCalls.push({
                  mode: input.mode,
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

          const interrupted = {
            roomId,
            seatId: worker.seatId,
            text: "lost receipt",
            clientRequestId: "interrupted",
          };
          db.exec(
            "CREATE TEMP TRIGGER fail_entry BEFORE INSERT ON project_room_entries WHEN NEW.client_request_id='interrupted' BEGIN SELECT RAISE(ABORT, 'write failed'); END",
          );
          expect(Exit.isFailure(yield* Effect.exit(service.sendSeat(interrupted)))).toBe(true);
          db.exec("DROP TRIGGER fail_entry");
          const attachments = [
            {
              id: "att_img_1",
              type: "image" as const,
              name: "file.png",
              sizeBytes: 10,
              mimeType: "image/png",
            },
          ];
          const rebuild = () =>
            Effect.map(Layer.build(Layer.fresh(testLayer)), (ctx) =>
              Context.get(ctx, RoomService.RoomService),
            );
          const local = {
            ...interrupted,
            attachments,
            clientRequestId: "local-files",
            text: "local files",
          };
          db.exec(
            "CREATE TEMP TRIGGER fail_local BEFORE INSERT ON project_room_entries WHEN NEW.client_request_id='local-files' BEGIN SELECT RAISE(ABORT, 'write failed'); END",
          );
          yield* Effect.flip(service.sendSeat(local));
          db.exec("DROP TRIGGER fail_local");
          expect(sentCalls.some((c) => c.text === local.text || c.text === interrupted.text)).toBe(
            false,
          );
          yield* service.sendSeat(interrupted);
          yield* service.sendSeat(local);
          const restarted = yield* rebuild();
          const changed = yield* Effect.result(
            restarted.sendSeat({
              ...local,
              attachments: [{ ...attachments[0]!, id: "att_img_2" }],
            }),
          );
          expect(changed).toMatchObject({ _tag: "Failure", failure: { requestMismatch: true } });
          expect(sentCalls.filter((c) => c.text === local.text).map((c) => c.mode)).toEqual([
            "queue",
          ]);
          const waiting = {
            ...local,
            seatId: leadSeat.seatId,
            clientRequestId: "waiting",
            text: "waiting",
          };
          const textWait = {
            ...waiting,
            clientRequestId: "text-wait",
            text: "text waiting",
            attachments: [],
          };
          expect((yield* restarted.sendSeat(textWait)).queued).toBe(true);
          expect((yield* restarted.sendSeat(waiting)).queued).toBe(true);
          expect((yield* restarted.sendSeat(waiting)).queued).toBe(true);
          expect(yield* store.listDeliveries()).toHaveLength(2);
          sharedLocalWriteLockArbitrator.clear();
          unreadable = worker.threadId;
          const afterRestart = yield* rebuild();
          yield* Effect.all(
            [
              afterRestart.startObserver(),
              afterRestart.sendSeat(waiting),
              afterRestart.sendSeat(textWait),
            ],
            { concurrency: "unbounded" },
          );
          expect(sentCalls.filter((c) => c.text.endsWith("waiting"))).toEqual([]);
          unreadable = undefined;
          for (const run of threadRecords.get(worker.threadId)!.runs) run.status = "completed";
          yield* Effect.all([afterRestart.sendSeat(textWait), afterRestart.sendSeat(waiting)], {
            concurrency: "unbounded",
          });
          expect(sentCalls.filter((c) => c.text.endsWith("waiting")).map((c) => c.text)).toEqual([
            "text waiting",
            "waiting",
          ]);
          expect(sharedLocalWriteLockArbitrator.listWaiters()).toHaveLength(0);
          sharedLocalWriteLockArbitrator.clear();
          yield* afterRestart.sendSeat(local);
          expect(sentCalls.filter((c) => c.text === local.text)).toHaveLength(1);
          for (const change of [
            { text: "changed" },
            { attachments },
            { seatId: leadSeat.seatId },
          ]) {
            expect((yield* Effect.flip(service.sendSeat({ ...interrupted, ...change }))).code).toBe(
              "conflict",
            );
          }
          expect((yield* Effect.flip(service.postUserMessage(interrupted))).requestMismatch).toBe(
            true,
          );
          const recovered = yield* Effect.all(
            [service.sendSeat(interrupted), service.sendSeat(interrupted)],
            { concurrency: "unbounded" },
          );
          expect(recovered[0].entry?.id).toBe(recovered[1].entry?.id);
          expect(sentCalls.filter((call) => call.text === interrupted.text)).toHaveLength(1);
          expect((yield* Effect.flip(service.sendSeat({ ...interrupted, attachments }))).code).toBe(
            "conflict",
          );
          expect(
            (yield* Effect.flip(service.sendSeat({ ...interrupted, seatId: leadSeat.seatId })))
              .requestMismatch,
          ).toBe(true);
          const group = { roomId, text: "attachment", attachments, clientRequestId: "group-att" };
          yield* service.postUserMessage(group);
          expect(
            (yield* Effect.flip(service.postUserMessage({ ...group, attachments: [] }))).code,
          ).toBe("conflict");

          db.exec(
            "DROP TABLE project_room_deliveries; ALTER TABLE project_room_entries DROP COLUMN request_digest; ALTER TABLE project_room_entries DROP COLUMN delivery_failures_json; ALTER TABLE project_room_entries DROP COLUMN queued_handles_json",
          );
          makeRoomStoreFromDatabase(db);
          makeRoomStoreFromDatabase(db);
          expect((yield* service.sendSeat(interrupted)).entry?.id).toBe(recovered[0].entry?.id);
          expect(
            (yield* Effect.flip(service.sendSeat({ ...interrupted, attachments }))).requestMismatch,
          ).toBe(true);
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

it("Stage 1 handoff fidelity & cross-day lifecycle: 320-hanzi whiteboard + 500-hanzi summary preserve protected boundaries verbatim without overwriting blockers", () => {
  const encoder = new TextEncoder();
  const seatId = "seat:writer-1" as RoomSeatId;
  const roomId = "room:fidelity" as any;
  const whiteboard320 = "目标白板规划方案".repeat(40); // 320 hanzi
  const completed500 = "已完成脚本撰写与素材校对记录".repeat(42); // 546 hanzi
  const constraints = "禁止未经审批发布；禁止删除源素材";
  const blockers = "等待后期配音校对完成并确认封面标题";
  const artifactRefs = ["/workspace/out/final-v3.mp4", "/workspace/script/main.md"];

  const card = deriveFallbackSeatHandoffCard({
    seat: {
      seatId,
      handle: RoomHandle.make("writer"),
      contextGeneration: 2,
      handoffCard: {
        completedAndDecisions: "旧完成记录",
        inProgressAndBlockers: blockers,
        artifactRefs,
        constraints,
        updatedAt: NOW,
        generation: 1,
        sourceRunId: null,
      },
    },
    entries: [
      {
        seq: 1,
        id: "rent:own-1" as any,
        roomId,
        kind: "agent_post",
        fromSeatId: seatId,
        fromHandle: "writer",
        toHandles: [],
        wokenHandles: [],
        proposedWakeHandles: [],
        proposalApprovedAt: null,
        visibility: "room",
        sourceThreadId: null,
        sourceRunId: null,
        runStatus: null,
        text: completed500,
        createdAt: NOW,
      },
    ],
    rotationReason: "上下文触达硬上限（380000/400000 tokens）自动换班",
    isAutoRotation: true,
    generation: 2,
    now: NOW,
  });

  expect(card.inProgressAndBlockers).toBe(blockers);
  expect(card.constraints).toBe(constraints);
  expect(card.artifactRefs).toEqual(artifactRefs);
  expect(card.rotationReason).toContain("自动换班");

  const capsule = buildHandoffCapsuleV2({
    room: { id: roomId, title: "自动产线群", whiteboard: whiteboard320 },
    seat: {
      handle: RoomHandle.make("writer"),
      name: "主笔",
      role: "seat",
      responsibility: "负责文案与脚本撰写",
    },
    card,
    maxBytes: ROOM_HANDOFF_CAPSULE_MAX_CHARS,
  });

  expect(encoder.encode(capsule).byteLength).toBeLessThanOrEqual(ROOM_HANDOFF_CAPSULE_MAX_CHARS);
  expect(capsule).toContain(constraints);
  expect(capsule).toContain(blockers);
  expect(capsule).toContain("/workspace/out/final-v3.mp4");
  expect(capsule).toContain("/workspace/script/main.md");
  expect(capsule).toContain("换班原因：");

  // Cross-local-day policy: skipped in background sweep, triggered lazily on dispatch.
  const localZone = DateTime.zoneMakeLocal();
  const yesterdayDt = DateTime.makeUnsafe({
    year: 2026,
    month: 12,
    day: 22,
    hours: 23,
    minutes: 30,
    seconds: 0,
    timeZone: localZone,
  });
  const todayDt = DateTime.makeUnsafe({
    year: 2026,
    month: 12,
    day: 23,
    hours: 0,
    minutes: 10,
    seconds: 0,
    timeZone: localZone,
  });
  const yesterday = DateTime.formatIso(yesterdayDt);
  const todayMs = DateTime.toEpochMillis(todayDt);
  const sweepDecision = evaluateSeatContextLifecycle({
    roomPolicy: { rotateOnNewLocalDay: true },
    usedTokens: 1_000,
    modelMaxTokens: 400_000,
    lastActiveAt: yesterday,
    nowMs: todayMs,
    includeNewLocalDay: false,
  });
  expect(sweepDecision.action).toBe("none");

  const dispatchDecision = evaluateSeatContextLifecycle({
    roomPolicy: { rotateOnNewLocalDay: true },
    usedTokens: 1_000,
    modelMaxTokens: 400_000,
    lastActiveAt: yesterday,
    nowMs: todayMs,
    includeNewLocalDay: true,
  });
  expect(dispatchDecision).toMatchObject({ action: "rotate", reason: "new_local_day" });
});

it.effect(
  "Stage 1 end-to-end: scheduled clean trigger, auto_production 20-hop relay, letCook queue_on_finish, fallback dedupe, deliveryMode=queue, 400K activeProviderThreadId, write lock arbitration, emergency stopRoom, whiteboard pin/CAS, and attachments",
  () =>
    Effect.gen(function* () {
      sharedLocalWriteLockArbitrator.clear();
      const db = new NodeSqlite.DatabaseSync(":memory:");
      let seq = 0;
      const store = makeRoomStoreFromDatabase(db, {
        uuidV4: Effect.sync(() => `s1-${++seq}`),
      });
      const observerSubscribed = yield* Deferred.make<void>();
      let observerMilestone: { target: number; done: Deferred.Deferred<void> } | null = null;
      const wrappedStore: typeof store = {
        ...store,
        setObserverSequence: (s) =>
          store
            .setObserverSequence(s)
            .pipe(
              Effect.tap(() =>
                observerMilestone !== null && s >= observerMilestone.target
                  ? Deferred.succeed(observerMilestone.done, undefined)
                  : Effect.void,
              ),
            ),
      };
      let sweepReads = 0;
      const eventPubSub = yield* PubSub.unbounded<any>();
      const threadRecords = new Map<ThreadId, any>();
      const sentCalls: Array<{
        threadId: ThreadId;
        commandId: string;
        messageId: string;
        text: string;
        attachments?: readonly unknown[];
        mode: "auto" | "queue" | "steer";
        freshContext?: boolean;
      }> = [];
      const interruptCalls: Array<{ threadId: ThreadId; runId?: string }> = [];
      let nextRunNum = 0;
      const PROJECT_MAIN = ProjectId.make("proj:s1-main");

      const makeThread = (
        id: ThreadId,
        opts?: {
          runtimeMode?: "full-access" | "approval-required";
          interactionMode?: "default" | "plan";
          activeProviderThreadId?: string | null;
        },
      ) => ({
        id,
        projectId: PROJECT_MAIN,
        title: `Thread ${id}`,
        modelSelection: { instanceId: "codex" as any, model: "gpt-5" },
        runtimeMode: opts?.runtimeMode ?? "full-access",
        interactionMode: opts?.interactionMode ?? "default",
        worktreePath: null,
        branch: "main",
        activeProviderThreadId: opts?.activeProviderThreadId ?? `pt:${id}:active`,
        deletedAt: null,
        delegatedFrom: null,
        lineage: { parentThreadId: null, relationshipToParent: "root" },
        parentThreadId: null,
        pullRequests: [],
      });

      const holding = yield* Deferred.make<void>();
      const refuse = yield* Deferred.make<void>();
      let shellUnavailable = false;
      let receiptAvailable = false;
      const leadThread = ThreadId.make("thread:s1-lead");
      const writerAThread = ThreadId.make("thread:s1-writer-a");
      const writerBThread = ThreadId.make("thread:s1-writer-b");
      const editorThread = ThreadId.make("thread:s1-editor");
      const roThread = ThreadId.make("thread:s1-ro");

      threadRecords.set(leadThread, {
        thread: makeThread(leadThread, { activeProviderThreadId: "pt:lead:new" }),
        runs: [],
        messages: [],
        providerThreads: [
          {
            id: "pt:lead:old",
            status: "idle",
            contextUsage: { usedTokens: 405_000, maxTokens: 400_000 },
          },
          {
            id: "pt:lead:new",
            status: "open",
            contextUsage: { usedTokens: 2_000, maxTokens: 400_000 },
          },
        ],
        providerTurns: [
          {
            providerThreadId: "pt:lead:old",
            ordinal: 1,
            tokenUsage: { usedTokens: 405_000, maxTokens: 400_000 },
          },
          {
            providerThreadId: "pt:lead:new",
            ordinal: 1,
            tokenUsage: { usedTokens: 2_000, maxTokens: 400_000 },
          },
        ],
        turnItems: [],
        runtimeRequests: [],
      });
      for (const id of [writerAThread, writerBThread, editorThread]) {
        threadRecords.set(id, {
          thread: makeThread(id, { activeProviderThreadId: `pt:${id}` }),
          runs: [],
          messages: [],
          providerThreads: [{ id: `pt:${id}`, status: "open", contextUsage: null }],
          providerTurns: [],
          turnItems: [],
          runtimeRequests: [],
        });
      }
      threadRecords.set(roThread, {
        thread: makeThread(roThread, {
          runtimeMode: "approval-required",
          interactionMode: "plan",
          activeProviderThreadId: `pt:${roThread}`,
        }),
        runs: [],
        messages: [],
        providerThreads: [{ id: `pt:${roThread}`, status: "open", contextUsage: null }],
        providerTurns: [],
        turnItems: [],
        runtimeRequests: [],
      });

      const attachmentsDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "waiter-"));
      const waitingId = createPendingAttachmentId("txt"),
        imageId = createPendingAttachmentId();
      const testLayer = RoomService.layer.pipe(
        Layer.provideMerge(Layer.succeed(RoomStore, wrappedStore)),
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(ServerConfig.ServerConfig, { attachmentsDir } as never),
            Layer.succeed(CommandReceiptStore.CommandReceiptStoreV2, {
              getByCommandId: (command: string) =>
                command === "read-back"
                  ? receiptAvailable
                    ? Effect.succeedSome({ status: "accepted", threadId: writerAThread })
                    : Effect.fail(
                        new ProjectRoomError({
                          code: "storage_error",
                          message: "receipt unavailable",
                        }),
                      )
                  : Effect.succeedNone,
            } as never),
            Layer.succeed(EventSink.EventSinkV2, {
              latestSequence: () => Effect.succeed(1),
              stream: () =>
                Stream.unwrap(
                  Effect.gen(function* () {
                    const sub = yield* PubSub.subscribe(eventPubSub);
                    yield* Deferred.succeed(observerSubscribed, undefined);
                    return Stream.fromSubscription(sub);
                  }),
                ),
            } as never),
            Layer.succeed(ThreadManagement.ThreadManagementService, {
              getThreadRecords: (id: ThreadId, fields: readonly string[]) => {
                if (id === writerAThread && fields.includes("turnItems")) sweepReads++;
                return threadRecords.has(id)
                  ? Effect.succeed(threadRecords.get(id))
                  : Effect.fail(
                      new ProjectRoomError({ code: "not_found", message: `Missing ${id}` }),
                    );
              },
              getThreadShell: (id: ThreadId) =>
                shellUnavailable && id === writerAThread
                  ? Effect.fail(
                      new ProjectRoomError({
                        code: "orchestration_error",
                        message: "shell unavailable",
                      }),
                    )
                  : Effect.succeed(threadRecords.get(id)?.thread ?? null),
              sendToThread: (input: any) =>
                input.text === "blocked-refusal"
                  ? Effect.gen(function* () {
                      yield* Deferred.succeed(holding, undefined);
                      yield* Deferred.await(refuse);
                      return yield* new ThreadManagement.ThreadManagementWorktreeRestoreError({
                        threadId: input.threadId,
                        cause: "test",
                      });
                    })
                  : input.text === "accepted-without-run"
                    ? Effect.fail(
                        new ThreadManagement.ThreadManagementDurableRunProjectionError({
                          threadId: input.threadId,
                          messageId: input.messageId,
                        }),
                      )
                    : input.text === "refuse-wait"
                      ? Effect.fail(
                          new ThreadManagement.ThreadManagementThreadArchivedError({
                            threadId: input.threadId,
                          }),
                        )
                      : Effect.sync(() => {
                          const runId = RunId.make(`run:s1-${++nextRunNum}`);
                          sentCalls.push({
                            threadId: input.threadId,
                            commandId: input.commandId,
                            messageId: input.messageId,
                            text: input.text,
                            attachments: input.attachments,
                            mode: input.mode,
                            freshContext: input.freshContext,
                          });
                          const rec = threadRecords.get(input.threadId)!;
                          rec.runs.push({
                            id: runId,
                            ordinal: rec.runs.length + 1,
                            status: input.mode === "queue" ? "queued" : "running",
                            userMessageId: input.messageId,
                            completedAt: null,
                          });
                          return { delivery: input.mode === "queue" ? "queued" : "started", runId };
                        }),
              interruptThread: (input: any) =>
                Effect.sync(() => {
                  interruptCalls.push({ threadId: input.threadId, runId: input.runId });
                  const rec = threadRecords.get(input.threadId);
                  if (!rec) return { type: "no_active_run" as const };
                  const target =
                    input.runId !== undefined
                      ? rec.runs.find((r: any) => r.id === input.runId)
                      : rec.runs.find((r: any) => r.status === "running" || r.status === "queued");
                  if (!target || target.status === "completed" || target.status === "failed") {
                    return { type: "no_active_run" as const };
                  }
                  target.status = "interrupted";
                  return { type: "interrupt_requested" as const, run: target, dispatch: {} };
                }),
            } as never),
            Layer.succeed(ThreadLaunchService, {} as never),
            Layer.succeed(ProjectService.ProjectService, {
              getById: () =>
                Effect.succeed({
                  _tag: "Some",
                  value: {
                    id: PROJECT_MAIN,
                    title: "MainRepo",
                    workspaceRoot: "/tmp/s1-shared-repo",
                  },
                }),
            } as never),
            Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(ENV_ID),
            } as never),
            Layer.succeed(PeerLinks.PeerLinks, {
              get: () => Effect.succeed({ _tag: "None" }),
              resolve: () =>
                Effect.fail(
                  new ProjectRoomError({ code: "orchestration_error", message: "offline" }),
                ),
            } as never),
            Layer.succeed(PeerMcpClient.PeerMcpClient, {
              call: () =>
                Effect.fail(
                  new ProjectRoomError({ code: "orchestration_error", message: "no remote" }),
                ),
            } as never),
            Layer.succeed(SecureRandom.SecureRandom, {
              uuidV4: () => Effect.sync(() => `u-${++seq}`),
              randomBytes: () => Effect.succeed(new Uint8Array(16)),
              next: () => Effect.succeed(0.5),
            } as never),
          ),
        ),
      );

      try {
        yield* Effect.gen(function* () {
          const service = yield* RoomService.RoomService;
          yield* service.startObserver();
          yield* Deferred.await(observerSubscribed);

          // 1. Create room with auto_production preset.
          const created = yield* service.createRoom({
            threadId: leadThread,
            title: "Auto Production Room",
            whiteboard: "目标：每日自动产出视频稿件\n\n---\n历史记录：初始化",
            preset: "auto_production",
          });
          const roomId = created.room.id;
          expect(created.room.wakePolicy).toBe("assisted");
          expect(created.room.hopBudgetPerHumanTurn).toBe(24);

          // 2. Watermark strictly picks activeProviderThreadId (2,000), NOT old idle 405,000.
          const leadView = created.seats.find((s) => s.seatId === created.room.leadSeatId)!;
          expect(leadView.contextWatermark?.usedTokens).toBe(2_000);
          expect(leadView.contextWatermark?.level).toBe("ok");
          expect(leadView.contextWatermark?.usageUnknown).toBe(false);

          // Add 2 local writable seats + 1 editor + 1 read_only seat.
          yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("writer-a"),
            workspaceMode: "local",
            writeScopePath: "content/a",
            threadId: writerAThread,
          });
          yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("writer-b"),
            workspaceMode: "local",
            writeScopePath: "content/b",
            threadId: writerBThread,
          });
          const snapAfterAdd = yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("editor"),
            workspaceMode: "local",
            threadId: editorThread,
          });
          const snapWithRo = yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("reviewer"),
            workspaceMode: "read_only",
            threadId: roThread,
          });
          const writerASeat = snapAfterAdd.seats.find((s) => s.handle === "writer-a")!;
          const writerBSeat = snapAfterAdd.seats.find((s) => s.handle === "writer-b")!;
          const editorSeat = snapAfterAdd.seats.find((s) => s.handle === "editor")!;
          const roSeat = snapWithRo.seats.find((s) => s.handle === "reviewer")!;

          // Missing token usage on writer-a MUST return usageUnknown=true and usedTokens=null.
          expect(writerASeat.contextWatermark?.usedTokens).toBeNull();
          expect(writerASeat.contextWatermark?.usageUnknown).toBe(true);

          // Summary exposes compact seatSummaries for sidebar rows.
          const summaryRes = yield* service.listRooms({});
          const roomSummary = summaryRes.rooms.find((r) => r.room.id === roomId)!;
          expect(roomSummary.seatSummaries?.length).toBe(5);
          expect(
            roomSummary.seatSummaries?.find((s) => s.handle === "lead")?.contextRatio,
          ).toBeCloseTo(2_000 / 400_000);

          // 3. Scheduled clean trigger resets hopBudget, increments currentRound, suppresses delta.
          yield* store.incrementHopsUsed({ roomId, delta: 10, now: NOW });
          const schedRes = yield* service.triggerScheduledRun({
            roomId,
            scheduledTaskId: "scheduled-task:daily-1" as any,
            title: "每日产线",
            prompt: "生成今日三篇稿件并发布",
            contextMode: "clean",
            commandId: "cmd:sched-round-1" as any,
            messageId: "msg:sched-round-1" as any,
          });
          expect(schedRes.status).toBe("triggered");
          expect(schedRes.round).toBe(1);
          const roomAfterSched = (yield* store.getRoom(roomId))!;
          expect(roomAfterSched.hopsUsedSinceHuman).toBe(0);
          expect(roomAfterSched.currentRound).toBe(1);
          const schedSent = sentCalls.at(-1)!;
          expect(schedSent.freshContext).toBe(true);
          expect(schedSent.text).toContain("生成今日三篇稿件并发布");
          // Suppress delta check for clean scheduled message.
          const suppressedDelta = yield* prepareRoomDeltaForProviderTurn({
            roomStore: store,
            environmentId: ENV_ID,
            threadId: leadThread,
            messageId: "cmd:sched-round-1:msg" as any,
          });
          expect(suppressedDelta).toBeNull();

          // While lead's run is still live, second scheduled trigger skips without stacking!
          const skippedActive = yield* service.triggerScheduledRun({
            roomId,
            scheduledTaskId: "scheduled-task:daily-1" as any,
            title: "每日产线",
            prompt: "重复触发",
            contextMode: "clean",
            commandId: "cmd:sched-round-dup" as any,
            messageId: "msg:sched-round-dup" as any,
          });
          expect(skippedActive).toEqual({ status: "skipped", reason: "previous_round_active" });

          // Clear lead run and test paused room skips trigger.
          threadRecords.get(leadThread)!.runs.at(-1)!.status = "completed";
          yield* service.pauseRoom({ roomId, reason: "人工维护" });
          const skippedPaused = yield* service.triggerScheduledRun({
            roomId,
            scheduledTaskId: "scheduled-task:daily-1" as any,
            title: "每日产线",
            prompt: "暂停期不应触发",
            contextMode: "clean",
            commandId: "cmd:sched-round-paused" as any,
            messageId: "msg:sched-round-paused" as any,
          });
          expect(skippedPaused).toEqual({ status: "skipped", reason: "room_paused" });
          expect(
            (yield* service.sendSeat({ roomId, seatId: writerASeat.seatId, text: "paused direct" }))
              .delivered,
          ).toBe(true);
          expect(
            (yield* service.postUserMessage({
              roomId,
              toHandles: ["writer-a"],
              text: "paused post",
            })).wokenHandles,
          ).toEqual(["writer-a"]);
          yield* service.resumeRoom({ roomId });

          // 4. Write lock arbitration: non-overlapping scopes run in parallel (`auto`); overlapping (`editor` with no scope) queues (`queue`); `read_only` never takes lock.
          sharedLocalWriteLockArbitrator.clear();
          threadRecords.get(writerAThread)!.runs = [];
          threadRecords.get(writerBThread)!.runs = [];
          threadRecords.get(editorThread)!.runs = [];
          db.exec(
            "CREATE TEMP TRIGGER fail_second BEFORE INSERT ON project_room_deliveries WHEN (SELECT COUNT(*) FROM project_room_deliveries)>0 BEGIN SELECT RAISE(ABORT,'second seat'); END",
          );
          const aborted = yield* Effect.result(
            service.postUserMessage({
              roomId,
              text: "atomic",
              toHandles: ["writer-a", "editor"],
              clientRequestId: "atomic",
            }),
          );
          db.exec("DROP TRIGGER fail_second");
          expect(aborted._tag).toBe("Failure");
          expect(yield* store.findEntryByClientRequestId(roomId, "atomic")).toBeNull();
          expect(sentCalls.some((c) => c.text === "atomic")).toBe(false);
          shellUnavailable = true;
          const isolated = {
            roomId,
            text: "isolated",
            toHandles: ["writer-a", "writer-b"],
            clientRequestId: "isolated",
          };
          const partial = yield* service.postUserMessage(isolated);
          expect(partial.queuedHandles).toEqual(["writer-a"]);
          expect(partial.wokenHandles).toEqual(["writer-b"]);
          const pending = (yield* store.listDeliveries())[0]!;
          expect(pending.attempts).toBe(1);
          expect(pending.retryAt).toBeGreaterThan(0);
          expect(
            db.prepare("SELECT diagnostic FROM project_room_deliveries").get()?.diagnostic,
          ).toContain("shell unavailable");
          shellUnavailable = false;
          expect((yield* service.postUserMessage(isolated)).wokenHandles).toEqual([
            "writer-b",
            "writer-a",
          ]);
          for (const thread of [writerAThread, writerBThread])
            for (const run of threadRecords.get(thread)!.runs) run.status = "completed";
          const readBack = {
            roomId,
            seatId: writerASeat.seatId,
            text: "read-back",
            clientRequestId: "read-back",
          };
          db.exec(
            "CREATE TEMP TRIGGER fail_settlement BEFORE DELETE ON project_room_deliveries WHEN OLD.delivery_key='read-back' BEGIN SELECT RAISE(ABORT,'lost settlement'); END",
          );
          expect((yield* service.sendSeat(readBack)).queued).toBe(true);
          db.exec("DROP TRIGGER fail_settlement");
          expect((yield* service.sendSeat(readBack)).queued).toBe(true);
          receiptAvailable = true;
          expect((yield* service.sendSeat(readBack)).delivered).toBe(true);
          expect(sentCalls.filter((c) => c.text === "read-back")).toHaveLength(1);
          for (const run of threadRecords.get(writerAThread)!.runs) run.status = "completed";
          const both = yield* service.postUserMessage({
            roomId,
            text: "both",
            toHandles: ["writer-a", "editor"],
            clientRequestId: "two",
          });
          expect(both.skippedHandles).toEqual([]);
          expect(both.queuedHandles).toEqual(["editor"]);
          expect(both.wokenHandles).toEqual(["writer-a"]);
          const direct = yield* Effect.result(
            service.sendSeat({
              roomId,
              seatId: editorSeat.seatId,
              text: "direct",
              clientRequestId: "one",
            }),
          );
          expect(direct._tag).toBe("Success");
          const active = threadRecords.get(writerAThread)!.runs.at(-1)!;
          active.status = "completed";
          const done = yield* Deferred.make<void>();
          observerMilestone = { target: 9, done };
          yield* Effect.all(
            [
              service.startObserver(),
              service.sendSeat({
                roomId,
                seatId: editorSeat.seatId,
                text: "direct",
                clientRequestId: "one",
              }),
              PubSub.publish(eventPubSub, {
                sequence: 9,
                event: {
                  type: "run.updated",
                  threadId: writerAThread,
                  payload: { id: active.id, status: "completed" },
                },
              }),
            ],
            { concurrency: "unbounded" },
          );
          yield* Deferred.await(done);
          expect((yield* store.findEntryByClientRequestId(roomId, "two"))?.wokenHandles).toEqual([
            "writer-a",
            "editor",
          ]);
          expect(sentCalls.filter((c) => c.threadId === editorThread).map((c) => c.text)).toEqual([
            "both",
            "direct",
          ]);
          for (const run of threadRecords.get(editorThread)!.runs) run.status = "completed";
          sharedLocalWriteLockArbitrator.clear();
          yield* service.agentSendSeat({
            roomId,
            callerThreadId: leadThread,
            targetHandle: "writer-a",
            text: "写稿 A",
          });
          expect(sentCalls.at(-1)!.mode).toBe("auto");
          const writeARunId = threadRecords.get(writerAThread)!.runs.at(-1)!.id;

          // Non-overlapping scope `content/b` runs in parallel (`auto`)!
          yield* service.agentSendSeat({
            roomId,
            callerThreadId: leadThread,
            targetHandle: "writer-b",
            text: "写稿 B",
          });
          expect(sentCalls.at(-1)!.mode).toBe("auto");

          // `editor` has no scopePath -> overlaps `content/a` and `content/b` -> MUST wait in write-lock queue (NOT dispatched immediately!).
          const sentCountBeforeEditor = sentCalls.length;
          NodeFS.writeFileSync(NodePath.join(attachmentsDir, waitingId + ".txt"), "wait");
          const waiting = {
            roomId,
            seatId: editorSeat.seatId,
            text: "",
            attachments: [
              {
                type: "file" as const,
                id: waitingId,
                name: "wait.txt",
                mimeType: "text/plain",
                sizeBytes: 4,
              },
            ],
          };
          yield* service.sendSeat(waiting);
          NodeFS.unlinkSync(NodePath.join(attachmentsDir, waitingId + ".txt"));
          const retainedId = waitingId.replace("pending-", "room-");
          expect(
            NodeFS.readFileSync(NodePath.join(attachmentsDir, retainedId + ".txt"), "utf8"),
          ).toBe("wait");
          expect(sentCalls.length).toBe(sentCountBeforeEditor);
          expect(yield* store.listDeliveries()).toMatchObject([
            { seatId: editorSeat.seatId, dispatched: 0 },
          ]);

          threadRecords.get(writerAThread)!.runs.at(-1)!.status = "completed";
          threadRecords.get(writerBThread)!.runs.at(-1)!.status = "completed";
          yield* store.markSeatDispatchesReported({
            roomId,
            seatId: writerASeat.seatId,
            runId: writeARunId,
          });
          yield* store.markSeatDispatchesReported({
            roomId,
            seatId: writerBSeat.seatId,
            runId: threadRecords.get(writerBThread)!.runs.at(-1)!.id,
          });
          const drained = yield* Deferred.make<void>();
          observerMilestone = { target: 9, done: drained };
          yield* PubSub.publish(eventPubSub, {
            sequence: 9,
            event: {
              type: "run.updated",
              threadId: writerAThread,
              payload: { id: writeARunId, status: "completed" },
            },
          });
          yield* Deferred.await(drained);
          observerMilestone = null;
          expect(sentCalls.find((c) => c.threadId === editorThread && c.text === "")).toMatchObject(
            { mode: "queue", attachments: [{ ...waiting.attachments[0], id: retainedId }] },
          );
          expect(
            sharedLocalWriteLockArbitrator
              .listWaiters()
              .filter((w) => w.seatId === editorSeat.seatId),
          ).toHaveLength(0);
          // Explicit `deliveryMode: "queue"` strictly queues even when no conflict.
          sharedLocalWriteLockArbitrator.clear();
          yield* service.agentSendSeat({
            roomId,
            callerThreadId: leadThread,
            targetHandle: "editor",
            text: "排队指令",
            deliveryMode: "queue",
          });
          expect(sentCalls.at(-1)!.mode).toBe("queue");

          // 5. `letCook=true` lead accepts `queue_on_finish` (and downgrades `steer` -> `queue_on_finish`) without interrupting.
          const feed1 = yield* service.agentFeedLead({
            roomId,
            callerThreadId: writerAThread,
            summary: "稿件 A 初稿完成",
            mode: "queue_on_finish",
            sourceRunId: writeARunId,
          });
          expect(feed1.appliedMode).toBe("queue_on_finish");
          expect(feed1.entry.wokenHandles).toEqual(["lead"]);
          expect(sentCalls.at(-1)!.mode).toBe("queue");

          const feed2 = yield* service.agentFeedLead({
            roomId,
            callerThreadId: writerBThread,
            summary: "稿件 B 初稿完成",
            mode: "steer",
          });
          expect(feed2.appliedMode).toBe("queue_on_finish");
          expect(sentCalls.at(-1)!.mode).toBe("queue");

          // 6. Auto-production 20-hop relay stays well inside budget (24) and tests fallback auto-report dedupe!
          // Finish editor's and writer-a's prior runs, mark editor's setup dispatch reported so P0-4 compensation scan does not fire during the 20-hop relay count, then dispatch a fresh unreported run on writer-a that fails -> triggers ONE deduplicated fallback.
          // Release editor's prior whole-repo local lock so lead's fallback dispatch can execute immediately.
          for (const prev of threadRecords.get(editorThread)!.runs) {
            prev.status = "completed";
            yield* store.markSeatDispatchesReported({
              roomId,
              seatId: editorSeat.seatId,
              runId: prev.id,
            });
          }
          sharedLocalWriteLockArbitrator.releaseBySeat(editorSeat.seatId);
          for (const prev of threadRecords.get(writerAThread)!.runs) {
            prev.status = "completed";
          }
          yield* service.agentSendSeat({
            roomId,
            callerThreadId: leadThread,
            targetHandle: "writer-a",
            text: "补写一段开头（未显式回报测试）",
            deliveryMode: "queue",
          });
          const wARun = threadRecords.get(writerAThread)!.runs.at(-1)!;
          wARun.status = "failed";
          threadRecords.get(writerAThread)!.turnItems.push({
            id: "ti:err-1",
            runId: wARun.id,
            type: "error",
            failure: { message: "生成失败：超时" },
          });
          const beforeFallbackCount = sentCalls.filter((c) => c.threadId === leadThread).length;
          // A terminal run can wait many sweeps for its room's next human budget.
          const beforeBlock = (yield* store.getRoom(roomId))!;
          yield* store.updateRoom({
            roomId,
            hopsUsedSinceHuman: beforeBlock.hopBudgetPerHumanTurn,
            now: NOW,
          });
          yield* TestClock.adjust("10 seconds");
          const blocked = (yield* store.getRoom(roomId))!;
          expect(blocked.lastBlockReason).toBe("fallback_hop_budget:24");
          const blockedReads = sweepReads;
          yield* TestClock.adjust("60 seconds");
          expect(sweepReads).toBe(blockedReads);
          expect((yield* store.getRoom(roomId))!.updatedAt).toBe(blocked.updatedAt);
          expect(sentCalls.filter((c) => c.threadId === leadThread)).toHaveLength(
            beforeFallbackCount,
          );
          yield* store.updateRoom({
            roomId,
            hopsUsedSinceHuman: beforeBlock.hopsUsedSinceHuman,
            now: NOW,
          });
          yield* TestClock.adjust("10 seconds");
          expect(sentCalls.filter((c) => c.threadId === leadThread)).toHaveLength(
            beforeFallbackCount + 1,
          );

          const fallbackDone = yield* Deferred.make<void>();
          observerMilestone = { target: 11, done: fallbackDone };
          yield* PubSub.publish(eventPubSub, {
            sequence: 10,
            event: {
              type: "run.updated",
              threadId: writerAThread,
              payload: { id: wARun.id, status: "failed" },
            },
          });
          // Second duplicate terminal event MUST be deduplicated.
          yield* PubSub.publish(eventPubSub, {
            sequence: 11,
            event: {
              type: "run.updated",
              threadId: writerAThread,
              payload: { id: wARun.id, status: "failed" },
            },
          });
          yield* Deferred.await(fallbackDone);
          observerMilestone = null;
          const fallbackEntries = (yield* store.listEntries({ roomId, limit: 100 })).filter((e) =>
            e.text.includes("[自动兜底回报 · @writer-a"),
          );
          expect(fallbackEntries.length).toBe(1);
          expect(sentCalls.filter((c) => c.threadId === leadThread).length).toBe(
            beforeFallbackCount + 1,
          );

          // Simulate full 20-hop auto_production relay (2 writers + 1 editor + 2 rework rounds + publish).
          yield* service.postUserMessage({ roomId, text: "开启整轮自动产线模拟" });
          const relaySteps: ReadonlyArray<Effect.Effect<unknown, ProjectRoomError>> = [
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "writer-a",
              text: "写稿 A",
            }),
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "writer-b",
              text: "写稿 B",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: writerAThread,
              summary: "A 初稿完成",
              mode: "queue_on_finish",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: writerBThread,
              summary: "B 初稿完成",
              mode: "queue_on_finish",
            }),
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "editor",
              text: "合成 v1",
              deliveryMode: "queue",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: editorThread,
              summary: "v1 渲染完成",
              mode: "queue_on_finish",
            }),
            // Rework round 1
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "writer-a",
              text: "返工 1: 改 A",
            }),
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "writer-b",
              text: "返工 1: 改 B",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: writerAThread,
              summary: "A v2 完成",
              mode: "queue_on_finish",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: writerBThread,
              summary: "B v2 完成",
              mode: "queue_on_finish",
            }),
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "editor",
              text: "合成 v2",
              deliveryMode: "queue",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: editorThread,
              summary: "v2 渲染完成",
              mode: "queue_on_finish",
            }),
            // Rework round 2
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "writer-a",
              text: "返工 2: 微调 A",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: writerAThread,
              summary: "A 终稿完成",
              mode: "queue_on_finish",
            }),
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "editor",
              text: "终版合成",
              deliveryMode: "queue",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: editorThread,
              summary: "终版渲染完成",
              mode: "queue_on_finish",
            }),
            // Final QA & publish
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "reviewer",
              text: "终审",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: roThread,
              summary: "终审通过",
              mode: "queue_on_finish",
            }),
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "editor",
              text: "发布归档",
              deliveryMode: "queue",
            }),
            service.agentFeedLead({
              roomId,
              callerThreadId: editorThread,
              summary: "已发布完成",
              mode: "queue_on_finish",
            }),
          ];
          for (const step of relaySteps) {
            yield* step;
          }
          const afterRelay = (yield* store.getRoom(roomId))!;
          expect(afterRelay.hopsUsedSinceHuman).toBe(20);
          expect(afterRelay.hopsUsedSinceHuman).toBeLessThanOrEqual(
            afterRelay.hopBudgetPerHumanTurn,
          );

          // 7. Read-only mode drift is blocked on dispatch.
          threadRecords.get(roThread)!.thread.runtimeMode = "full-access";
          const driftedExit = yield* Effect.exit(
            service.agentSendSeat({
              roomId,
              callerThreadId: leadThread,
              targetHandle: "reviewer",
              text: "检查权限漂移",
            }),
          );
          expect(Exit.isFailure(driftedExit)).toBe(true);
          expect((yield* store.getRoom(roomId))!.lastBlockReason).toContain("drifted");
          // Restore read_only mode.
          threadRecords.get(roThread)!.thread.runtimeMode = "approval-required";
          threadRecords.get(roThread)!.thread.interactionMode = "plan";

          // 8. Whiteboard atomic pin preserves pinned header + optimistic lock rejects stale version.
          const beforePinVer = (yield* store.getRoom(roomId))!.whiteboardVersion ?? 1;
          yield* service.feedLead({
            roomId,
            summary: "新固定进度 A",
            mode: "passive_pin",
            pinToWhiteboard: true,
          });
          const afterPin = (yield* store.getRoom(roomId))!;
          expect(afterPin.whiteboard).toContain("目标：每日自动产出视频稿件");
          expect(afterPin.whiteboard).toContain("新固定进度 A");
          expect(afterPin.whiteboardVersion).toBe(beforePinVer + 1);

          const staleWbExit = yield* Effect.exit(
            service.updateRoom({
              roomId,
              whiteboard: "覆盖尝试",
              expectedWhiteboardVersion: beforePinVer,
            }),
          );
          expect(Exit.isFailure(staleWbExit)).toBe(true);

          // 9. Attachments in sendSeat and postUserMessage persist into entry.artifactRefs.
          NodeFS.writeFileSync(NodePath.join(attachmentsDir, imageId + ".png"), Buffer.alloc(1234));
          sharedLocalWriteLockArbitrator.removeWaitersForRoom(roomId);
          const imageRequest = {
            roomId,
            seatId: editorSeat.seatId,
            text: "请看这张参考图",
            attachments: [
              {
                type: "image",
                id: imageId,
                name: "cover.png",
                mimeType: "image/png",
                sizeBytes: 1234,
              },
            ],
          } as const;
          const sendWithAtt = yield* service.sendSeat(imageRequest);
          expect(sendWithAtt.queued).toBe(true);
          for (const holder of sharedLocalWriteLockArbitrator.listHolders()) {
            for (const run of threadRecords.get(holder.threadId)!.runs) run.status = "completed";
          }
          const released = yield* Deferred.make<void>();
          observerMilestone = { target: 50, done: released };
          yield* PubSub.publish(eventPubSub, {
            sequence: 50,
            event: {
              type: "run.updated",
              threadId: writerAThread,
              payload: { id: writeARunId, status: "completed" },
            },
          });
          yield* Deferred.await(released);
          expect(sentCalls.filter((c) => c.text === imageRequest.text)).toHaveLength(1);

          expect(sendWithAtt.entry?.artifactRefs).toMatchObject([
            {
              label: "cover.png",
              type: "image",
              attachmentId: imageId.replace("pending-", "room-"),
              mimeType: "image/png",
              sizeBytes: 1234,
            },
          ]);

          const fileId = createPendingAttachmentId("pdf");
          NodeFS.writeFileSync(NodePath.join(attachmentsDir, fileId + ".pdf"), Buffer.alloc(4096));
          const postWithAtt = yield* service.postUserMessage({
            roomId,
            text: "补充文档",
            toHandles: [RoomHandle.make("writer-b")],
            attachments: [
              {
                type: "file",
                id: fileId,
                name: "brief.pdf",
                mimeType: "application/pdf",
                sizeBytes: 4096,
              },
            ],
          });
          expect(postWithAtt.entry.artifactRefs).toMatchObject([
            {
              label: "brief.pdf",
              type: "file",
              attachmentId: fileId.replace("pending-", "room-"),
              mimeType: "application/pdf",
              sizeBytes: 4096,
            },
          ]);

          // 10. Emergency stopRoom persists pausedAt, cancels queued runs, accurately distinguishes idle vs stopped.
          // Mark reviewer's run already completed so reviewer has zero active/queued runs (`idle`).
          for (const prev of threadRecords.get(roThread)!.runs) {
            prev.status = "completed";
          }
          sharedLocalWriteLockArbitrator.clear();
          yield* service.sendSeat({ roomId, seatId: writerASeat.seatId, text: "hold" });
          yield* service.sendSeat({ ...waiting, text: "must never start" });
          expect(
            (yield* store.listDeliveries()).some(
              (row) => row.seatId === editorSeat.seatId && !row.dispatched,
            ),
          ).toBe(true);
          const stopRes = yield* service.stopRoom({ roomId });
          expect(sharedLocalWriteLockArbitrator.listWaiters()).toHaveLength(0);
          expect(yield* store.listDeliveries()).toEqual([]);
          expect(sentCalls.some((c) => c.text === "must never start")).toBe(false);
          expect(stopRes.snapshot.room.pausedAt).not.toBeNull();
          expect(stopRes.allStopped).toBe(true);
          const roStop = stopRes.results?.find((r) => r.seatId === roSeat.seatId);
          expect(roStop?.outcome).toBe("idle");
          expect(stopRes.interruptedHandles).not.toContain("reviewer");
          const editorStop = stopRes.results?.find((r) => r.seatId === editorSeat.seatId);
          expect(editorStop?.outcome).toBe("stopped");
          expect(editorStop?.cancelledQueuedCount ?? 0).toBeGreaterThanOrEqual(1);

          // 11. listWorkflows RPC method returns cleanly even when Workflows service is unmounted.
          const wfList = yield* service.listWorkflows({ roomId });
          expect(wfList).toEqual({ roomId, workflows: [], available: false });
          expect(PROJECT_ROOM_WS_METHODS.projectRoomListWorkflows).toBe(
            "projectRoom.listWorkflows",
          );
          expect(
            CLIENT_GUARDED_RPC_SCOPES[PROJECT_ROOM_WS_METHODS.projectRoomUpdateSeat],
          ).toBeDefined();
          yield* service.resumeRoom({ roomId });
          sharedLocalWriteLockArbitrator.clear();
          const rejecting = yield* Effect.forkChild(
            Effect.result(
              service.sendSeat({ roomId, seatId: writerASeat.seatId, text: "blocked-refusal" }),
            ),
          );
          yield* Deferred.await(holding);
          yield* service.agentSendSeat({
            roomId,
            callerThreadId: leadThread,
            targetHandle: "editor",
            text: "queued agent",
          });
          expect(sharedLocalWriteLockArbitrator.listWaiters()).toHaveLength(1);
          yield* Deferred.succeed(refuse, undefined);
          yield* Fiber.join(rejecting);
          expect(sentCalls.at(-1)?.text).toBe("queued agent");
          for (const run of threadRecords.get(editorThread)!.runs) run.status = "completed";
          const hold = service.sendSeat({ roomId, seatId: writerASeat.seatId, text: "hold" });
          const waitForEditor = (text: string) =>
            service.sendSeat({ roomId, seatId: editorSeat.seatId, clientRequestId: text, text });
          yield* hold;
          threadRecords.get(editorThread)!.thread.archivedAt = NOW;
          const archived = yield* Effect.result(
            service.sendSeat({
              roomId,
              seatId: editorSeat.seatId,
              text: "archived-now",
              clientRequestId: "archived-now",
            }),
          );
          expect(archived._tag).toBe("Failure");
          threadRecords.get(editorThread)!.thread.archivedAt = null;
          expect((yield* waitForEditor("refuse-wait")).queued).toBe(true);
          const run = threadRecords.get(writerAThread)!.runs.at(-1)!;
          for (const previous of threadRecords.get(writerAThread)!.runs)
            previous.status = "completed";
          const doneRefusal = yield* Deferred.make<void>();
          observerMilestone = { target: 80, done: doneRefusal };
          yield* PubSub.publish(eventPubSub, {
            sequence: 80,
            event: {
              type: "run.updated",
              threadId: writerAThread,
              payload: { id: run.id, status: "completed" },
            },
          });
          yield* Deferred.await(doneRefusal);
          expect(
            (yield* store.findEntryByClientRequestId(roomId, "refuse-wait"))?.failedHandles,
          ).toEqual(["editor"]);
          expect(yield* store.listDeliveries()).toEqual([]);
          expect((yield* waitForEditor("accepted-without-run")).delivered).toBe(true);
          expect(
            (yield* store.findEntryByClientRequestId(roomId, "accepted-without-run"))?.wokenHandles,
          ).toEqual(["editor"]);
          yield* hold;
          expect((yield* waitForEditor("removed")).queued).toBe(true);
          yield* service.removeSeat({ roomId, seatId: editorSeat.seatId });
          expect(
            (yield* store.findEntryByClientRequestId(roomId, "removed"))?.failedHandles,
          ).toEqual(["editor"]);
          expect(yield* store.listDeliveries()).toEqual([]);
          const waitForLead = (text: string) =>
            service.sendSeat({
              roomId,
              seatId: created.room.leadSeatId,
              clientRequestId: text,
              text,
            });
          expect((yield* waitForLead("archived")).queued).toBe(true);
          yield* service.archiveRoom({ roomId, archived: true });
          expect(
            (yield* store.findEntryByClientRequestId(roomId, "archived"))?.failedHandles,
          ).toEqual(["lead"]);
          expect(yield* store.listDeliveries()).toEqual([]);
          yield* service.archiveRoom({ roomId, archived: false });
          expect((yield* waitForLead("deleted")).queued).toBe(true);
          db.prepare("DELETE FROM project_rooms WHERE id=?").run(roomId);
          expect(yield* store.listDeliveries()).toEqual([]);
          expect(
            sentCalls.filter((c) =>
              ["refuse-wait", "removed", "archived", "deleted"].includes(c.text),
            ),
          ).toEqual([]);
          void writerBSeat;
        }).pipe(Effect.provide(testLayer), Effect.scoped);
      } finally {
        NodeFS.rmSync(attachmentsDir, { recursive: true, force: true });
        sharedLocalWriteLockArbitrator.clear();
        db.close();
      }
    }),
);

it.effect(
  "guards all V2.1 P0/P1 invariants: canonical write scopes, strict dispatch report, whiteboard protection, mandatory scheduled task, deferred auto-rotation, scheduled mutex, and workflow stop lookup errors",
  () =>
    Effect.gen(function* () {
      const { db, store } = makeTestStore();
      const tmpRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-room-scope-"));
      try {
        // P0-2: path canonicalization (relative vs absolute, symlink, escaping path widens to full repo).
        const srcDir = NodePath.join(tmpRoot, "src");
        const subDir = NodePath.join(tmpRoot, "apps", "web");
        const linkPath = NodePath.join(tmpRoot, "src-link");
        const outsideDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-room-outside-"));
        try {
          NodeFS.mkdirSync(srcDir, { recursive: true });
          NodeFS.mkdirSync(subDir, { recursive: true });
          NodeFS.symlinkSync(srcDir, linkPath);
          expect(canonicalizeWriteScopePath(tmpRoot, "src")).toBe("src");
          expect(canonicalizeWriteScopePath(tmpRoot, srcDir)).toBe("src");
          expect(writeScopesOverlap("src", srcDir, tmpRoot)).toBe(true);
          expect(writeScopesOverlap("src", linkPath, tmpRoot)).toBe(true);
          expect(writeScopesOverlap("src", "apps/web", tmpRoot)).toBe(false);
          expect(canonicalizeWriteScopePath(tmpRoot, "../escape")).toBeNull();
          expect(canonicalizeWriteScopePath(tmpRoot, outsideDir)).toBeNull();
          expect(writeScopesOverlap(outsideDir, "src", tmpRoot)).toBe(true);
        } finally {
          NodeFS.rmSync(outsideDir, { recursive: true, force: true });
        }

        const leadThread = ThreadId.make("thread:p0-lead");
        const seatThread = ThreadId.make("thread:p0-seat");
        const { room, lead } = yield* store.createRoomWithLead({
          projectId: REPO_A,
          title: "Adversarial Room",
          whiteboard: "M".repeat(8_000),
          rules: "",
          wakePolicy: "assisted",
          hopBudgetPerHumanTurn: 24,
          leadSeat: {
            handle: RoomHandle.make("lead"),
            name: "Lead",
            responsibility: "Coordinate",
            environmentId: ENV_ID,
            threadId: leadThread,
            letCook: true,
          },
          now: NOW,
        });
        const { seat } = yield* store.addSeat({
          roomId: room.id,
          handle: RoomHandle.make("writer"),
          name: "Writer",
          responsibility: "Draft",
          role: "seat",
          targetProjectId: REPO_A,
          environmentId: ENV_ID,
          threadId: seatThread,
          workspaceMode: "worktree",
          letCook: false,
          lastSeenSeq: 0,
          now: NOW,
        });

        // P0-3: duplicate report for dispatch A must NOT mark dispatch B reported.
        const dispA = yield* store.recordDispatch({
          roomId: room.id,
          round: 1,
          seatId: seat.seatId,
          seatHandle: seat.handle,
          fromSeatId: lead.seatId,
          fromHandle: lead.handle,
          runId: RunId.make("run:disp-a"),
          now: NOW,
        });
        const dispB = yield* store.recordDispatch({
          roomId: room.id,
          round: 1,
          seatId: seat.seatId,
          seatHandle: seat.handle,
          fromSeatId: lead.seatId,
          fromHandle: lead.handle,
          runId: RunId.make("run:disp-b"),
          now: NOW,
        });
        expect(
          yield* store.markSeatDispatchesReported({
            roomId: room.id,
            seatId: seat.seatId,
            runId: dispA.runId,
          }),
        ).toBe(1);
        // Second duplicate call for dispA returns 0 and leaves dispB untouched!
        expect(
          yield* store.markSeatDispatchesReported({
            roomId: room.id,
            seatId: seat.seatId,
            runId: dispA.runId,
          }),
        ).toBe(0);
        const unsettledAfter = yield* store.listUnsettledDispatchesForSeat({
          roomId: room.id,
          seatId: seat.seatId,
        });
        expect(unsettledAfter.map((d) => d.id)).toEqual([dispB.id]);

        // P0-4: fallback retry after send failure preserves fallback_delivered=0 and finds existing entry.
        const claimed = yield* store.claimFallbackDispatch({
          roomId: room.id,
          seatId: seat.seatId,
          runId: dispB.runId!,
          completedAt: NOW,
        });
        expect(claimed?.id).toBe(dispB.id);
        const fixedId = `fallback:${room.id}:${dispB.runId}` as ProjectRoomEntry["id"];
        yield* store.appendEntryIfAbsent({
          id: fixedId,
          roomId: room.id,
          kind: "lead_feed",
          fromSeatId: seat.seatId,
          fromHandle: seat.handle,
          toHandles: [lead.handle],
          wokenHandles: [],
          visibility: "room",
          sourceThreadId: seat.threadId,
          sourceRunId: dispB.runId,
          runStatus: "failed",
          text: "fallback",
          now: NOW,
        });
        yield* store.releaseFallbackDispatchClaim(dispB.id);
        const reClaimed = yield* store.claimFallbackDispatch({
          roomId: room.id,
          seatId: seat.seatId,
          runId: dispB.runId!,
          completedAt: NOW,
        });
        expect(reClaimed?.id).toBe(dispB.id);
        expect(
          yield* store.appendEntryIfAbsent({
            id: fixedId,
            roomId: room.id,
            kind: "lead_feed",
            fromSeatId: seat.seatId,
            fromHandle: seat.handle,
            toHandles: [lead.handle],
            wokenHandles: [],
            visibility: "room",
            sourceThreadId: seat.threadId,
            sourceRunId: dispB.runId,
            runStatus: "failed",
            text: "fallback",
            now: NOW,
          }),
        ).toBeNull();
        expect((yield* store.findEntryById(room.id, fixedId))?.id).toBe(fixedId);
        yield* store.markFallbackDispatchDelivered({ id: dispB.id, completedAt: NOW });
        expect(
          yield* store.listUnsettledDispatchesForSeat({ roomId: room.id, seatId: seat.seatId }),
        ).toEqual([]);

        // P0-6: 8,000-char manual whiteboard rejects pin append without truncating manual body.
        const pinExit = yield* Effect.exit(
          store.appendWhiteboardPin({
            roomId: room.id,
            entryText: "OK",
            maxChars: 8_000,
            now: NOW,
          }),
        );
        expect(Exit.isFailure(pinExit)).toBe(true);
        const afterReject = yield* store.getRoom(room.id);
        expect(afterReject?.whiteboard).toBe("M".repeat(8_000));

        // FIFO evicts marked auto-pins while preserving shorter manual body.
        yield* store.updateRoom({
          roomId: room.id,
          whiteboard: "人工核心目标\n\n---\n[自动进度] 旧进度-" + "A".repeat(120),
          now: NOW,
        });
        const pinned = yield* store.appendWhiteboardPin({
          roomId: room.id,
          entryText: "新进度-" + "B".repeat(50),
          maxChars: 120,
          now: NOW,
        });
        expect(pinned.whiteboard).toContain("人工核心目标");
        expect(pinned.whiteboard).not.toContain("旧进度-");
        expect(pinned.whiteboard).toContain("新进度-");

        // P0-7: scheduled handoff preserves mandatoryTask verbatim even under huge constraints/whiteboard.
        const longConstraints = "严禁未审批外发。".repeat(120);
        const mandatoryTask = "生成今日 3 篇稿件，完成后停在审核前，请勿发布。";
        const capsule = buildHandoffCapsuleV2({
          room: { id: room.id, title: room.title, whiteboard: "白板".repeat(400) },
          seat,
          card: {
            completedAndDecisions: "完成项".repeat(300),
            inProgressAndBlockers: "当前阻塞",
            artifactRefs: ["out/a.md"],
            constraints: longConstraints,
            rotationReason: null,
            updatedAt: NOW,
            generation: 2,
            sourceRunId: null,
          },
          mandatoryTask,
        });
        expect(capsule).toContain(mandatoryTask);

        // P0-8: deferred auto-rotation preserves pendingHandoffIsAuto and rotationReason.
        yield* store.setSeatPendingHandoff({
          roomId: room.id,
          seatId: seat.seatId,
          mode: "handoff",
          note: null,
          isAuto: true,
          rotationReason: "跨本地自然日首次接单自动换班",
        });
        const reloadedSeat = (yield* store.listSeats(room.id)).find(
          (s) => s.seatId === seat.seatId,
        )!;
        expect(reloadedSeat.pendingHandoffIsAuto).toBe(true);
        expect(reloadedSeat.pendingHandoffRotationReason).toBe("跨本地自然日首次接单自动换班");
        expect(reloadedSeat.pendingHandoffNote).toBeNull();

        // P1-1: reserveScheduledRound enforces atomic mutex & idempotent restart recovery.
        const staleBefore = IsoDateTime.make("2026-12-21T15:58:00.000Z");
        const r1 = yield* store.reserveScheduledRound({
          roomId: room.id,
          commandId: "sched-cmd-1",
          now: NOW,
          staleBeforeIso: staleBefore,
        });
        expect(r1.status).toBe("reserved");
        const r2 = yield* store.reserveScheduledRound({
          roomId: room.id,
          commandId: "sched-cmd-2",
          now: NOW,
          staleBeforeIso: staleBefore,
        });
        expect(r2.status).toBe("busy");
        yield* store.finalizeScheduledRound({
          roomId: room.id,
          commandId: "sched-cmd-1",
          runId: "run:sched-1",
          now: NOW,
        });
        const r1Retry = yield* store.reserveScheduledRound({
          roomId: room.id,
          commandId: "sched-cmd-1",
          now: NOW,
          staleBeforeIso: staleBefore,
        });
        expect(r1Retry).toEqual({
          status: "already_triggered",
          round: r1.status === "reserved" ? r1.round : 0,
          runId: "run:sched-1",
        });

        // P1-2: RoomWorkflowBridge.listWorkflows includeAll traverses >100 entries and flags lookup failures.
        for (let i = 0; i < 105; i += 1) {
          yield* store.reserveRoomWorkflowLink({
            roomId: room.id,
            workflowName: "daily",
            idempotencyKey: `k-${i}`,
            now: NOW,
          });
          yield* store.finalizeRoomWorkflowLink({
            roomId: room.id,
            workflowName: "daily",
            idempotencyKey: `k-${i}`,
            workflowRunId: `wf-${i}`,
            now: NOW,
          });
        }
        const bridge = makeRoomWorkflowBridge({
          roomStore: store,
          localEnvironmentId: ENV_ID,
          workflows: {
            start: () => Effect.die("unused"),
            resume: () => Effect.die("unused"),
            cancel: () => Effect.die("unused"),
            get: (id: string) =>
              id === "wf-104"
                ? Effect.fail(
                    new ProjectRoomError({ code: "storage_error", message: "boom" }) as any,
                  )
                : Effect.succeed({
                    run: {
                      runId: id,
                      workflowName: "daily",
                      status: "completed",
                      detail: null,
                      createdAt: NOW,
                      updatedAt: NOW,
                    },
                    steps: [],
                  } as any),
          } as any,
        });
        const allWfs = yield* bridge.listWorkflows({
          roomId: room.id,
          includeAll: true,
          throwOnLookupError: true,
        });
        expect(allWfs.length).toBe(105);
        expect(allWfs.find((w) => w.link.workflowRunId === "wf-104")?.lookupFailed).toBe(true);
      } finally {
        sharedLocalWriteLockArbitrator.clear();
        NodeFS.rmSync(tmpRoot, { recursive: true, force: true });
        db.close();
      }
    }),
);

// P0-1: Production-topology Effect Layer ordering test verifying ScheduledTaskService gets RoomService even when another consumer requests it first.
it.effect(
  "wires RoomService into ScheduledTaskService in production layer order (outer consumer depends on scheduled tasks first)",
  () =>
    Effect.gen(function* () {
      class MockScheduledConsumer extends Context.Service<
        MockScheduledConsumer,
        { readonly hasRoom: boolean }
      >()("t3/room/RoomService.test/MockScheduledConsumer") {}
      const layerMockRoom = Layer.succeed(RoomService.RoomService, {
        marker: "live-room-service",
      } as unknown as RoomService.RoomServiceShape);
      const layerMockScheduled = Layer.effect(
        MockScheduledConsumer,
        Effect.gen(function* () {
          const opt = yield* Effect.serviceOption(RoomService.RoomService);
          return { hasRoom: opt._tag === "Some" };
        }),
      ).pipe(Layer.provide(layerMockRoom));
      const layerOuter = Layer.effectDiscard(Effect.serviceOption(MockScheduledConsumer)).pipe(
        Layer.provide(layerMockScheduled),
      );
      const layerProd = Layer.mergeAll(layerMockRoom, layerMockScheduled).pipe(
        Layer.provide(layerOuter),
      );
      const resolved = yield* Effect.serviceOption(MockScheduledConsumer).pipe(
        Effect.provide(layerProd),
      );
      expect(resolved._tag === "Some" && resolved.value.hasRoom).toBe(true);
    }),
);

it.effect("coalesces pending room refreshes independently in first-seen order", () =>
  Effect.gen(function* () {
    const updates = RoomService.makeRoomUpdates();
    const fast = yield* updates.subscribe;
    const slow = yield* updates.subscribe;
    const a = RoomId.make("room-a");
    const b = RoomId.make("room-b");
    for (let i = 0; i < 5000; i++) updates.publish(a);
    updates.publish(b);
    expect(yield* fast.pipe(Stream.take(1), Stream.runCollect)).toEqual([a]);
    updates.publish(a);
    expect(yield* fast.pipe(Stream.take(2), Stream.runCollect)).toEqual([b, a]);
    expect(yield* slow.pipe(Stream.take(2), Stream.runCollect)).toEqual([a, b]);
  }),
);

it.effect(
  "records all 3 consecutive non-lead turn summaries while subagents stay pending, keeps lead completed summaries narrow for legacy clients, and holds fallback on cross-run active background items",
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
        const sentCalls: Array<{ threadId: ThreadId; text: string }> = [];
        const recordCalls: Array<{
          threadId: ThreadId;
          fields: ReadonlyArray<string>;
          filter?: any;
        }> = [];
        const threadRecords = new Map<ThreadId, any>();
        const leadThread = ThreadId.make("thread:batch1-lead");
        const workerThread = ThreadId.make("thread:batch1-worker");

        const makeThread = (
          id: ThreadId,
          runtimeMode = "full-access",
          interactionMode = "default",
        ) => ({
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

        threadRecords.set(leadThread, {
          thread: makeThread(leadThread),
          runs: [],
          providerThreads: [],
          turnItems: [],
          runtimeRequests: [],
        });
        threadRecords.set(workerThread, {
          thread: makeThread(workerThread, "approval-required", "plan"),
          runs: [],
          providerThreads: [
            {
              id: "pt:worker",
              pendingBackgroundTasks: [{ taskId: "sub-active-1", kind: "subagent" }],
            },
          ],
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
                  Effect.succeedSome({ id, title: "Repo A", workspaceRoot: "/tmp/repo-a" }),
              } as never),
              Layer.succeed(GitVcsDriver.GitVcsDriver, {} as never),
              Layer.succeed(ThreadLaunchService, {
                launch: () => Effect.die("unused"),
              } as never),
              Layer.succeed(ThreadManagement.ThreadManagementService, {
                getThreadRecords: (
                  id: ThreadId,
                  fields: ReadonlyArray<string>,
                  filter?: {
                    readonly runIds?: ReadonlyArray<RunId>;
                    readonly turnItemRunIds?: ReadonlyArray<RunId | null>;
                  },
                ) =>
                  Effect.sync(() => {
                    recordCalls.push({ threadId: id, fields, filter });
                    const rec = threadRecords.get(id)!;
                    const runs =
                      filter?.runIds !== undefined
                        ? rec.runs.filter((r: any) => filter.runIds!.includes(r.id))
                        : rec.runs;
                    const turnItems =
                      filter?.turnItemRunIds !== undefined
                        ? rec.turnItems.filter((item: any) =>
                            filter.turnItemRunIds!.includes(item.runId),
                          )
                        : (filter as any)?.turnItemTypes !== undefined ||
                            (filter as any)?.turnItemStatuses !== undefined
                          ? rec.turnItems.filter(
                              (item: any) =>
                                ((filter as any).turnItemTypes === undefined ||
                                  (filter as any).turnItemTypes.includes(item.type)) &&
                                ((filter as any).turnItemStatuses === undefined ||
                                  (filter as any).turnItemStatuses.includes(item.status)),
                            )
                          : rec.turnItems;
                    return { ...rec, runs, turnItems };
                  }),
                getThreadShell: (id: ThreadId) =>
                  Effect.succeed(threadRecords.get(id)?.thread ?? null),
                sendToThread: (input: any) =>
                  Effect.sync(() => {
                    sentCalls.push({ threadId: input.threadId, text: input.text });
                    return { delivery: "started", run: { id: `run:wake-${sentCalls.length}` } };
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
                uuidV4: () => Effect.sync(() => `batch1-${++eventSeq}`),
              } as never),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const service = yield* RoomService.RoomService;
          yield* service.startObserver();
          yield* Deferred.await(observerSubscribed);

          const created = yield* service.createRoom({
            threadId: leadThread,
            title: "Batch 1 Room",
            wakePolicy: "assisted",
            hopBudgetPerHumanTurn: 4,
          });
          const roomId = created.room.id;
          yield* service.addSeat({
            roomId,
            handle: RoomHandle.make("worker"),
            threadId: workerThread,
            workspaceMode: "read_only",
          });

          const waitForSeq = (target: number) =>
            Effect.gen(function* () {
              const done = yield* Deferred.make<void>();
              observerMilestone = { target, done };
              yield* Deferred.await(done);
            });

          // 3 consecutive completed worker runs while sub-active-1 remains unfinished.
          const workerRec = threadRecords.get(workerThread)!;
          for (let i = 1; i <= 3; i += 1) {
            const runId = RunId.make(`run:w-${i}`);
            const completedAt = DateTime.makeUnsafe(`2026-01-01T00:0${i}:00.000Z`);
            workerRec.runs.push({ id: runId, ordinal: i, status: "completed", completedAt });
            workerRec.turnItems.push({
              runId,
              type: "assistant_message",
              text: `第 ${i} 轮完成内容`,
            });
            const seq = 20 + i;
            const waiter = waitForSeq(seq);
            yield* PubSub.publish(eventPubSub, {
              sequence: seq,
              event: {
                type: "run.updated",
                threadId: workerThread,
                payload: { id: runId, status: "completed" },
              },
            });
            yield* waiter;
          }

          // Re-emitting run:w-2 must not create a duplicate turn_summary.
          const dupWaiter = waitForSeq(30);
          yield* PubSub.publish(eventPubSub, {
            sequence: 30,
            event: {
              type: "run.updated",
              threadId: workerThread,
              payload: { id: RunId.make("run:w-2"), status: "completed" },
            },
          });
          yield* dupWaiter;

          // Lead regular completed turn still writes turn_summary for older/mobile clients,
          // using only the narrow single-run turnItemRunIds read.
          recordCalls.length = 0;
          const leadRec = threadRecords.get(leadThread)!;
          const leadOkId = RunId.make("run:lead-ok");
          leadRec.runs.push({
            id: leadOkId,
            ordinal: 1,
            status: "completed",
            completedAt: DateTime.makeUnsafe("2026-01-01T00:10:00.000Z"),
          });
          leadRec.turnItems.push({
            runId: leadOkId,
            type: "assistant_message",
            text: "lead normal reply",
          });
          const leadOkWaiter = waitForSeq(31);
          yield* PubSub.publish(eventPubSub, {
            sequence: 31,
            event: {
              type: "run.updated",
              threadId: leadThread,
              payload: { id: leadOkId, status: "completed" },
            },
          });
          yield* leadOkWaiter;
          const leadTurnItemCalls = recordCalls.filter(
            (c) => c.threadId === leadThread && c.fields.includes("turnItems"),
          );
          expect(leadTurnItemCalls.length).toBeGreaterThan(0);
          expect(
            leadTurnItemCalls.every(
              (c) =>
                (Array.isArray(c.filter?.turnItemRunIds) &&
                  c.filter.turnItemRunIds.length === 1 &&
                  c.filter.turnItemRunIds[0] === leadOkId) ||
                (c.fields.includes("subagents") &&
                  c.filter?.turnItemStatuses?.every((status: string) =>
                    ["pending", "running", "waiting"].includes(status),
                  )),
            ),
          ).toBe(true);

          // Lead failed turn still records a turn_summary.
          const leadFailId = RunId.make("run:lead-fail");
          leadRec.runs.push({
            id: leadFailId,
            ordinal: 2,
            status: "failed",
            completedAt: DateTime.makeUnsafe("2026-01-01T00:11:00.000Z"),
          });
          leadRec.turnItems.push({
            runId: leadFailId,
            type: "assistant_message",
            text: "lead failed",
          });
          const leadFailWaiter = waitForSeq(32);
          yield* PubSub.publish(eventPubSub, {
            sequence: 32,
            event: {
              type: "run.updated",
              threadId: leadThread,
              payload: { id: leadFailId, status: "failed" },
            },
          });
          yield* leadFailWaiter;

          // Cross-run active background turnItem holds fallback wake even when pendingBackgroundTasks is empty.
          workerRec.providerThreads[0].pendingBackgroundTasks = [];
          workerRec.turnItems.push({
            id: "bg-old-sub",
            runId: RunId.make("run:w-1"),
            type: "subagent",
            status: "running",
            prompt: "long review",
          });
          const workerSeat = (yield* store.listSeats(roomId)).find((s) => s.handle === "worker")!;
          const crossRunId = RunId.make("run:w-4");
          workerRec.runs.push({
            id: crossRunId,
            ordinal: 4,
            status: "completed",
            completedAt: DateTime.makeUnsafe("2026-01-01T00:12:00.000Z"),
          });
          workerRec.turnItems.push({
            id: "item:w-4",
            runId: crossRunId,
            type: "assistant_message",
            text: "turn 4 finished while older bg command runs",
          });
          yield* store.recordDispatch({
            roomId,
            round: 1,
            seatId: workerSeat.seatId,
            seatHandle: workerSeat.handle,
            fromHandle: "lead",
            runId: crossRunId,
            now: IsoDateTime.make("2026-01-01T00:12:00.000Z"),
          });
          const bgWaiter = waitForSeq(33);
          yield* PubSub.publish(eventPubSub, {
            sequence: 33,
            event: {
              type: "run.updated",
              threadId: workerThread,
              payload: { id: crossRunId, status: "completed" },
            },
          });
          yield* bgWaiter;

          const entries = yield* store.listEntries({ roomId, limit: 50 });
          const workerSummaries = entries.filter(
            (e) => e.kind === "turn_summary" && e.sourceThreadId === workerThread,
          );
          expect(workerSummaries.map((e) => e.sourceRunId)).toEqual([
            "run:w-1",
            "run:w-2",
            "run:w-3",
            "run:w-4",
          ]);
          const leadSummaries = entries.filter(
            (e) => e.kind === "turn_summary" && e.sourceThreadId === leadThread,
          );
          expect(leadSummaries.map((e) => e.sourceRunId)).toEqual(["run:lead-ok", "run:lead-fail"]);
          expect(sentCalls.length).toBe(0);
        }).pipe(Effect.provide(testLayer));
      } finally {
        sharedLocalWriteLockArbitrator.clear();
        db.close();
      }
    }),
);
