import * as NodeSqlite from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { emptyTaskboardLinkSummary } from "@t3tools/contracts/taskboard";
import { EnvironmentId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomHandle } from "@t3tools/contracts/room";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import { OrchestratorV2 } from "../../../orchestration-v2/Orchestrator.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { makeRoomStoreFromDatabase, RoomStore } from "../../../room/RoomStore.ts";
import { TaskboardService } from "../../../taskboard/TaskboardService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { layer as taskboardHandlersLayer } from "./handlers.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { TaskboardToolkit } from "./tools.ts";

const NOW = IsoDateTime.make("2026-12-21T16:00:00.000Z");
const ENV_ID = EnvironmentId.make("env:local");
const PROJECT_ID = ProjectId.make("proj:1");
const LEAD_THREAD = ThreadId.make("thread:lead");
const SEAT_THREAD = ThreadId.make("thread:seat");
const OUTSIDE_THREAD = ThreadId.make("thread:outside");

function makeThreadShell(id: ThreadId) {
  return {
    ...liveThreadShell(id),
    projectId: PROJECT_ID,
    title: String(id),
    delegatedFrom: null,
  };
}

it.effect(
  "blocks non-lead active room seats from writing TaskBoard while allowing lead and outside threads",
  () =>
    Effect.gen(function* () {
      const db = new NodeSqlite.DatabaseSync(":memory:");
      let seq = 0;
      const roomStore = makeRoomStoreFromDatabase(db, {
        uuidV4: Effect.sync(() => `tb-${++seq}`),
      });

      try {
        const { room } = yield* roomStore.createRoomWithLead({
          projectId: PROJECT_ID,
          title: "Guard Room",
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

        yield* roomStore.addSeat({
          roomId: room.id,
          handle: RoomHandle.make("advisor"),
          name: "Advisor",
          responsibility: "Review only",
          role: "seat",
          targetProjectId: PROJECT_ID,
          environmentId: ENV_ID,
          threadId: SEAT_THREAD,
          workspaceMode: "read_only",
          letCook: false,
          lastSeenSeq: 0,
          now: NOW,
        });

        const createdCount = { value: 0 };
        const mockDeps = Layer.mergeAll(
          Layer.succeed(RoomStore, roomStore),
          Layer.succeed(OrchestratorV2, {
            getThreadShell: (id: ThreadId) => Effect.succeed(makeThreadShell(id)),
          } as never),
          Layer.succeed(ThreadManagementService, {
            getThreadShell: (id: ThreadId) => Effect.succeed(makeThreadShell(id)),
          } as never),
          Layer.succeed(TaskboardService, {
            create: (input: { title: string }) => {
              createdCount.value += 1;
              return Effect.succeed({
                task: {
                  id: createdCount.value,
                  title: input.title,
                  description: "",
                  status: "todo" as const,
                  repo: "",
                  projectId: "",
                  canvasId: null,
                  parkReason: "",
                  nextStep: "",
                  currentThreadId: "",
                  currentThreadTitle: "",
                  closeSummary: "",
                  prUrl: "",
                  closeCommit: "",
                  closedThreadId: "",
                  sortOrder: createdCount.value,
                  createdAt: NOW,
                  updatedAt: NOW,
                  closedAt: null,
                  relayCount: 0,
                  commitCount: 0,
                  linkSummary: emptyTaskboardLinkSummary(),
                },
                events: [],
                links: [],
              });
            },
          } as never),
        );
        const testLayer = McpToolAccess.HandlersLayer.layer(taskboardHandlersLayer).pipe(
          Layer.provide(mockDeps),
        );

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
          issuedAt: 0,
        });

        const toolkit = yield* TaskboardToolkit.pipe(Effect.provide(testLayer));
        const invoke = (
          input: { readonly title: string },
          scope: McpInvocationContext.McpInvocationScope,
        ) =>
          toolkit
            .handle("taskboard_create", input as never)
            .pipe(
              Stream.unwrap,
              Stream.run(Sink.last()),
              Effect.flatMap(Effect.fromOption),
              Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
              Effect.provide(mockDeps),
            );

        // Non-lead seat via RoomStore fallback MUST be rejected.
        const seatResult = yield* invoke({ title: "Should fail" }, scopeFor(SEAT_THREAD));
        expect(seatResult.result).toMatchObject({ code: "capability_denied" });
        expect(String((seatResult.result as { message?: string }).message)).toContain(
          "Non-lead project room seat @advisor cannot modify the TaskBoard",
        );
        expect(createdCount.value).toBe(0);

        // Non-lead seat via McpInvocationContext.roomMembership (production /mcp path) MUST be rejected.
        const seatScopeResult = yield* toolkit
          .handle("taskboard_create", { title: "Should fail via scope" } as never)
          .pipe(
            Stream.unwrap,
            Stream.run(Sink.last()),
            Effect.flatMap(Effect.fromOption),
            Effect.provideService(McpInvocationContext.McpInvocationContext, {
              ...scopeFor(SEAT_THREAD),
              roomId: room.id,
              roomMembership: {
                roomId: room.id,
                isLead: false,
                handle: "advisor",
                leadHandle: "lead",
              },
            }),
            Effect.provide(mockDeps),
          );
        expect(seatScopeResult.result).toMatchObject({ code: "capability_denied" });
        expect(String((seatScopeResult.result as { message?: string }).message)).toContain("@lead");
        expect(createdCount.value).toBe(0);

        // Lead seat MUST succeed.
        const leadResult = yield* invoke(
          { title: "Lead task" },
          {
            ...scopeFor(LEAD_THREAD),
            roomId: room.id,
            roomMembership: {
              roomId: room.id,
              isLead: true,
              handle: "lead",
              leadHandle: "lead",
            },
          },
        );
        expect(leadResult.result).toMatchObject({ task: { id: 1, title: "Lead task" } });
        expect(createdCount.value).toBe(1);

        // Outside thread MUST succeed.
        const outsideResult = yield* invoke({ title: "Outside task" }, scopeFor(OUTSIDE_THREAD));
        expect(outsideResult.result).toMatchObject({ task: { id: 2, title: "Outside task" } });
        expect(createdCount.value).toBe(2);

        // roomMembershipUnavailable MUST fail closed.
        const unavailableResult = yield* invoke(
          { title: "Should fail unavailable" },
          { ...scopeFor(OUTSIDE_THREAD), roomMembershipUnavailable: true },
        );
        expect(unavailableResult.result).toMatchObject({ code: "capability_denied" });
        expect(createdCount.value).toBe(2);

        // RoomStore lookup failure MUST fail closed instead of allowing write.
        const failingRoomStore = {
          ...roomStore,
          findActiveNonLeadSeat: () =>
            Effect.fail({
              _tag: "ProjectRoomError",
              code: "storage_error",
              message: "sqlite busy",
            } as never),
        };
        const errorGuardResult = yield* Effect.exit(
          McpToolAccess.assertRoomAllowsTaskboardWrite(
            scopeFor(OUTSIDE_THREAD),
            OUTSIDE_THREAD,
          ).pipe(Effect.provideService(RoomStore, failingRoomStore as never)),
        );
        expect(errorGuardResult._tag).toBe("Failure");
      } finally {
        db.close();
      }
    }),
);
