import * as NodeSqlite from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { EnvironmentId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomHandle } from "@t3tools/contracts/room";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { RoomService } from "../../../room/RoomService.ts";
import { makeRoomStoreFromDatabase, RoomStore } from "../../../room/RoomStore.ts";
import { makeRoomWorkflowBridge } from "../../../room/RoomWorkflowBridge.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { layer as roomHandlersLayer } from "./handlers.ts";
import { RoomToolkit } from "./tools.ts";

const NOW = IsoDateTime.make("2026-12-22T01:00:00.000Z");
const ENV_ID = EnvironmentId.make("env:local");
const PROJECT_ID = ProjectId.make("proj:1");
const LEAD_THREAD = ThreadId.make("thread:lead");
const SEAT_THREAD = ThreadId.make("thread:seat");

it.effect("restricts t3_room_handoff_seat to the room lead", () =>
  Effect.gen(function* () {
    const db = new NodeSqlite.DatabaseSync(":memory:");
    let seq = 0;
    const roomStore = makeRoomStoreFromDatabase(db, {
      uuidV4: Effect.sync(() => `hg-${++seq}`),
    });

    try {
      const { room } = yield* roomStore.createRoomWithLead({
        projectId: PROJECT_ID,
        title: "Handoff Guard Room",
        whiteboard: "",
        rules: "",
        wakePolicy: "bench_only",
        hopBudgetPerHumanTurn: 2,
        leadSeat: {
          handle: RoomHandle.make("lead"),
          name: "Lead",
          responsibility: "",
          environmentId: ENV_ID,
          threadId: LEAD_THREAD,
          letCook: true,
        },
        now: NOW,
      });

      const { seat: workerSeat } = yield* roomStore.addSeat({
        roomId: room.id,
        handle: RoomHandle.make("worker"),
        name: "Worker",
        responsibility: "Implement",
        role: "seat",
        targetProjectId: PROJECT_ID,
        environmentId: ENV_ID,
        threadId: SEAT_THREAD,
        workspaceMode: "worktree",
        letCook: false,
        lastSeenSeq: 0,
        now: NOW,
      });

      const handoffCalls: string[] = [];
      const mockDeps = Layer.mergeAll(
        Layer.succeed(RoomStore, roomStore),
        Layer.succeed(ThreadManagementService, {
          getThreadShell: (id: ThreadId) =>
            Effect.succeed({
              ...liveThreadShell(id),
              projectId: PROJECT_ID,
              title: String(id),
              delegatedFrom: null,
            }),
        } as never),
        Layer.succeed(RoomService, {
          getRoom: (input: { readonly roomId: typeof room.id }) =>
            Effect.gen(function* () {
              const current = yield* roomStore.getRoom(input.roomId);
              const seats = yield* roomStore.listSeats(input.roomId);
              return {
                room: current!,
                seats: seats.map((seat) => ({
                  ...seat,
                  threadTitle: seat.name,
                  projectTitle: "repo-a",
                  modelSelection: null,
                  state: "idle" as const,
                  activeRunSummary: null,
                  unreadCount: 0,
                  worktreePath: null,
                  branch: "main",
                  latestTurnSummary: null,
                  pendingRequestCount: 0,
                })),
                entries: [],
                pendingRequests: [],
                latestSeq: 0,
                ownerUnreadCount: 0,
                leadUnreadCount: 0,
              };
            }),
          handoffSeat: (input: { readonly seatId: typeof workerSeat.seatId }) => {
            handoffCalls.push(input.seatId);
            return Effect.succeed({
              seatId: input.seatId,
              contextGeneration: 2,
              status: "completed" as const,
              runId: "run:handoff-1",
              contextMode: "handoff" as const,
              entry: { seq: 1 },
            });
          },
        } as never),
      );

      const testLayer = McpToolAccess.HandlersLayer.layer(roomHandlersLayer).pipe(
        Layer.provide(mockDeps),
      );
      const toolkit = yield* RoomToolkit.pipe(Effect.provide(testLayer));

      const scopeFor = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
        environmentId: ENV_ID,
        requestNamespace: `provider:${threadId}`,
        thread: {
          threadId,
          providerSessionId: `session:${threadId}`,
          providerInstanceId: "codex" as never,
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        roomId: room.id,
        issuedAt: 0,
      });

      const invoke = (threadId: ThreadId, targetHandle = "worker") =>
        toolkit
          .handle("t3_room_handoff_seat", { targetHandle, note: "fresh start" } as never)
          .pipe(
            Stream.unwrap,
            Stream.run(Sink.last()),
            Effect.flatMap(Effect.fromOption),
            Effect.provideService(McpInvocationContext.McpInvocationContext, scopeFor(threadId)),
            Effect.provide(mockDeps),
          );

      const denied = yield* invoke(SEAT_THREAD);
      expect(denied.result).toMatchObject({ code: "capability_denied" });
      expect(handoffCalls).toHaveLength(0);

      const selfHandoff = yield* invoke(LEAD_THREAD, "lead");
      expect(selfHandoff.result).toMatchObject({ code: "invalid_request" });
      expect(handoffCalls).toHaveLength(0);

      const allowed = yield* invoke(LEAD_THREAD);
      expect(allowed.result).toMatchObject({
        seatId: workerSeat.seatId,
        targetHandle: "worker",
        contextGeneration: 2,
        status: "completed",
        runId: "run:handoff-1",
        contextMode: "handoff",
        seq: 1,
      });
      expect(handoffCalls).toEqual([workerSeat.seatId]);

      // P0-9: resolve_seat MUST return pure JSON (no explicit undefined fields) and pass Schema.Json encode/decode.
      const bridge = makeRoomWorkflowBridge({
        roomStore,
        localEnvironmentId: ENV_ID,
        workflows: {
          start: () => Effect.die("unused"),
          get: () => Effect.die("unused"),
          resume: () => Effect.die("unused"),
          cancel: () => Effect.die("unused"),
        } as never,
      });
      const cleanResolved = yield* bridge.resolveStepTarget({
        roomId: room.id,
        handle: "worker",
        executionMode: "clean",
      });
      const seatResolved = yield* bridge.resolveStepTarget({
        roomId: room.id,
        handle: "worker",
        executionMode: "seat_thread",
      });
      const decodeJson = Schema.decodeUnknownEffect(Schema.Json);
      yield* decodeJson(cleanResolved);
      yield* decodeJson(seatResolved);
      expect(Object.values(cleanResolved).every((v) => v !== undefined)).toBe(true);
      expect(Object.values(seatResolved).every((v) => v !== undefined)).toBe(true);
      expect("thread" in cleanResolved).toBe(false);
      expect("launch" in cleanResolved).toBe(true);
      expect("launch" in seatResolved).toBe(false);
      expect("thread" in seatResolved).toBe(true);
      const successor = ThreadId.make("thread:successor");
      const current = (yield* roomStore.getRoom(room.id))!;
      yield* roomStore.transferDirector({
        roomId: room.id,
        seatId: room.leadSeatId,
        expectedDirectoryVersion: current.directoryVersion,
        expectedThreadId: LEAD_THREAD,
        environmentId: ENV_ID,
        threadId: successor,
        title: "Successor",
        now: NOW,
        joinedEventSequence: 3,
      });
      expect((yield* invoke(LEAD_THREAD)).result).toMatchObject({ code: "capability_denied" });
      expect((yield* invoke(successor)).result).toMatchObject({ targetHandle: "worker" });
      expect(handoffCalls).toHaveLength(2);
    } finally {
      db.close();
    }
  }),
);

it.effect(
  "blocks non-lead t3_room_manage mutations except self handoffCard and exposes handoffCard/hopBudget in t3_room_read",
  () =>
    Effect.gen(function* () {
      const db = new NodeSqlite.DatabaseSync(":memory:");
      let seq = 0;
      const roomStore = makeRoomStoreFromDatabase(db, {
        uuidV4: Effect.sync(() => `mg-${++seq}`),
      });

      try {
        const { room } = yield* roomStore.createRoomWithLead({
          projectId: PROJECT_ID,
          title: "Role Lock Room",
          whiteboard: "目标：验证权限锁",
          rules: "",
          wakePolicy: "assisted",
          hopBudgetPerHumanTurn: 24,
          leadSeat: {
            handle: RoomHandle.make("lead"),
            name: "Lead",
            responsibility: "",
            environmentId: ENV_ID,
            threadId: LEAD_THREAD,
            letCook: true,
          },
          now: NOW,
        });
        yield* roomStore.updateRoom({
          roomId: room.id,
          hopsUsedSinceHuman: 5,
          lastBlockReason: "let_cook:@editor",
          now: NOW,
        });

        const { seat: workerSeat } = yield* roomStore.addSeat({
          roomId: room.id,
          handle: RoomHandle.make("worker"),
          name: "Worker",
          responsibility: "Write",
          role: "seat",
          targetProjectId: PROJECT_ID,
          environmentId: ENV_ID,
          threadId: SEAT_THREAD,
          workspaceMode: "local",
          letCook: false,
          lastSeenSeq: 0,
          now: NOW,
        });

        const savedCard = {
          completedAndDecisions: "已完成初稿",
          inProgressAndBlockers: "等待审稿意见",
          artifactRefs: ["/tmp/draft.md"],
          constraints: "禁止直接发布",
          updatedAt: NOW,
          generation: 1,
          sourceRunId: null,
        };
        yield* roomStore.saveSeatHandoffCard({
          roomId: room.id,
          seatId: workerSeat.seatId,
          card: savedCard,
        });

        const updateRoomCalls: unknown[] = [];
        const updateSeatCalls: unknown[] = [];
        const mockDeps = Layer.mergeAll(
          Layer.succeed(RoomStore, roomStore),
          Layer.succeed(ThreadManagementService, {
            getThreadShell: (id: ThreadId) =>
              Effect.succeed({
                ...liveThreadShell(id),
                projectId: PROJECT_ID,
                title: String(id),
                delegatedFrom: null,
              }),
            getThreadRecords: () => Effect.succeed(null),
          } as never),
          Layer.succeed(RoomService, {
            directorWork: () => Effect.succeed("#96 doing"),
            getRoom: (input: { readonly roomId: typeof room.id }) =>
              Effect.gen(function* () {
                const current = yield* roomStore.getRoom(input.roomId);
                const seats = yield* roomStore.listSeats(input.roomId);
                return {
                  room: current!,
                  seats: seats.map((seat) => ({
                    ...seat,
                    threadTitle: seat.name,
                    projectTitle: "repo-a",
                    modelSelection: null,
                    state: "idle" as const,
                    activeRunSummary: null,
                    unreadCount: 0,
                    worktreePath: null,
                    branch: "main",
                    latestTurnSummary: null,
                    pendingRequestCount: 0,
                  })),
                  entries: [],
                  pendingRequests: [],
                  latestSeq: 0,
                  ownerUnreadCount: 0,
                  leadUnreadCount: 0,
                };
              }),
            updateRoom: (input: unknown) => {
              updateRoomCalls.push(input);
              return Effect.succeed({} as never);
            },
            updateSeat: (input: unknown) => {
              updateSeatCalls.push(input);
              return Effect.succeed({} as never);
            },
          } as never),
        );

        const testLayer = McpToolAccess.HandlersLayer.layer(roomHandlersLayer).pipe(
          Layer.provide(mockDeps),
        );
        const toolkit = yield* RoomToolkit.pipe(Effect.provide(testLayer));

        const scopeFor = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
          environmentId: ENV_ID,
          requestNamespace: `provider:${threadId}`,
          thread: {
            threadId,
            providerSessionId: `session:${threadId}`,
            providerInstanceId: "codex" as never,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          roomId: room.id,
          issuedAt: 0,
        });

        const callTool = <T extends "t3_room_manage" | "t3_room_read">(
          tool: T,
          threadId: ThreadId,
          args: Record<string, unknown>,
        ) =>
          toolkit
            .handle(tool, args as never)
            .pipe(
              Stream.unwrap,
              Stream.run(Sink.last()),
              Effect.flatMap(Effect.fromOption),
              Effect.provideService(McpInvocationContext.McpInvocationContext, scopeFor(threadId)),
              Effect.provide(mockDeps),
            );

        const deniedPolicy = yield* callTool("t3_room_manage", SEAT_THREAD, {
          wakePolicy: "human_only",
        });
        expect(deniedPolicy.result).toMatchObject({ code: "capability_denied" });
        expect(updateRoomCalls).toHaveLength(0);

        const deniedOtherSeat = yield* callTool("t3_room_manage", SEAT_THREAD, {
          updateSeat: {
            handle: "lead",
            letCook: false,
          },
        });
        expect(deniedOtherSeat.result).toMatchObject({ code: "capability_denied" });
        expect(updateSeatCalls).toHaveLength(0);

        const deniedSelfRole = yield* callTool("t3_room_manage", SEAT_THREAD, {
          updateSeat: {
            handle: "worker",
            responsibility: "escalate",
            handoffCard: { constraints: "保留边界" },
          },
        });
        expect(deniedSelfRole.result).toMatchObject({ code: "capability_denied" });
        expect(updateSeatCalls).toHaveLength(0);

        const allowedSelfCard = yield* callTool("t3_room_manage", SEAT_THREAD, {
          updateSeat: {
            handle: "worker",
            handoffCard: { constraints: "保留禁发边界" },
          },
        });
        expect(allowedSelfCard.isFailure).toBe(false);
        expect(updateSeatCalls).toHaveLength(1);

        const workerBrief = yield* callTool("t3_room_read", SEAT_THREAD, { brief: true });
        expect(workerBrief.result).toMatchObject({
          whiteboard: "",
          handoffCard: null,
          entries: [],
          seats: expect.arrayContaining([
            expect.objectContaining({
              environmentId: ENV_ID,
              projectTitle: "repo-a",
              targetProjectId: PROJECT_ID,
            }),
          ]),
        });
        expect(workerBrief.result).not.toHaveProperty("directorWork");
        const leadBrief = yield* callTool("t3_room_read", LEAD_THREAD, { brief: true });
        expect(leadBrief.result).toMatchObject({
          directorWork: "#96 doing",
          whiteboard: "",
          entries: [],
        });
        const readRes = yield* callTool("t3_room_read", SEAT_THREAD, {});
        expect(readRes.result).toMatchObject({
          roomId: room.id,
          yourHandle: "worker",
          hopBudget: { limit: 24, used: 5, remaining: 19 },
          lastBlockReason: "let_cook:@editor",
          handoffCard: {
            constraints: "禁止直接发布",
            inProgressAndBlockers: "等待审稿意见",
            artifactRefs: ["/tmp/draft.md"],
          },
        });
      } finally {
        db.close();
      }
    }),
);
