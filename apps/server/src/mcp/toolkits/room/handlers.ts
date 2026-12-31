import { stableCommandId } from "../../OrchestratorMcpService.ts";
import { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  isRoomMilestone,
  type ProjectRoomError,
  type RoomId,
  type RoomRunStatus,
} from "@t3tools/contracts/room";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import {
  isOwnerRequest,
  seatStatusFilter,
  milestonePhase,
  projectActivity,
} from "../../../room/RoomActivity.ts";
import * as RoomService from "../../../room/RoomService.ts";
import * as RoomStore from "../../../room/RoomStore.ts";
import { makeOptionalRoomWorkflowBridge } from "../../../room/RoomWorkflowBridge.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { RoomToolkit } from "./tools.ts";

const toMcpFailure = (error: ProjectRoomError): OrchestratorMcpFailure =>
  new OrchestratorMcpFailure({
    code:
      error.code === "invalid_input" || error.code === "policy_blocked"
        ? "invalid_request"
        : error.code === "conflict"
          ? "invalid_request"
          : "orchestration_error",
    message: error.message,
  });

const unavailableRooms = () =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: "Project rooms service is not mounted in this server runtime.",
  });

const resolveCallerRoom = Effect.fn("mcp.room.resolveCallerRoom")(function* (operation: string) {
  const storeOpt = yield* Effect.serviceOption(RoomStore.RoomStore);
  const roomsOpt = yield* Effect.serviceOption(RoomService.RoomService);
  if (Option.isNone(storeOpt) || Option.isNone(roomsOpt)) {
    return yield* unavailableRooms();
  }
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadScope = yield* McpInvocationContext.requireThreadScope(scope, operation);
  const found = yield* storeOpt.value
    .findActiveSeatByThread(threadScope.thread.threadId, threadScope.environmentId)
    .pipe(Effect.mapError(toMcpFailure));
  if (found === null) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `${operation} is only available inside an active project room.`,
    });
  }
  return {
    scope: threadScope,
    room: found.room,
    seat: found.seat,
    rooms: roomsOpt.value,
  };
});

const handlers = {
  t3_room_manage: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const storeOpt = yield* Effect.serviceOption(RoomStore.RoomStore);
      const roomsOpt = yield* Effect.serviceOption(RoomService.RoomService);
      if (Option.isNone(storeOpt) || Option.isNone(roomsOpt)) {
        return yield* unavailableRooms();
      }
      const store = storeOpt.value;
      const rooms = roomsOpt.value;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const threadScope = yield* McpInvocationContext.requireThreadScope(scope, "t3_room_manage");
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const callerThreadId = threadScope.thread.threadId;

      const existing = yield* store
        .findSeatByThread(callerThreadId, {
          includeArchived: true,
          environmentId: threadScope.environmentId,
        })
        .pipe(Effect.mapError(toMcpFailure));

      let roomId: RoomId;
      if (existing !== null) {
        if (existing.seat.role !== "lead") {
          const hasRoomMutation =
            input.title !== undefined ||
            input.whiteboard !== undefined ||
            input.rules !== undefined ||
            input.preset !== undefined ||
            input.wakePolicy !== undefined ||
            input.hopBudgetPerHumanTurn !== undefined ||
            input.leadLetCook !== undefined ||
            input.contextPolicy !== undefined ||
            input.paused !== undefined ||
            input.pauseReason !== undefined ||
            (input.addSeats !== undefined && input.addSeats.length > 0) ||
            input.removeHandle !== undefined ||
            input.stopRoom === true ||
            input.archived !== undefined;
          const isSelfHandoffCardOnly =
            input.updateSeat !== undefined &&
            input.updateSeat.handle.toLowerCase() === existing.seat.handle.toLowerCase() &&
            input.updateSeat.name === undefined &&
            input.updateSeat.responsibility === undefined &&
            input.updateSeat.writeScopePath === undefined &&
            input.updateSeat.letCook === undefined &&
            input.updateSeat.contextPolicy === undefined &&
            input.updateSeat.handoffCard !== undefined;
          if (hasRoomMutation || (input.updateSeat !== undefined && !isSelfHandoffCardOnly)) {
            return yield* new OrchestratorMcpFailure({
              code: "capability_denied",
              message:
                "Only the room lead can modify room policy, manage seats, or pause/stop/archive the room. Non-lead seats may only update their own handoffCard.",
            });
          }
        }
        roomId = existing.room.id;
      } else {
        const created = yield* rooms
          .createRoom({
            threadId: input.leadThreadId ?? callerThreadId,
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.whiteboard === undefined ? {} : { whiteboard: input.whiteboard }),
            ...(input.rules === undefined ? {} : { rules: input.rules }),
            ...(input.preset === undefined ? {} : { preset: input.preset }),
            ...(input.wakePolicy === undefined ? {} : { wakePolicy: input.wakePolicy }),
            ...(input.hopBudgetPerHumanTurn === undefined
              ? {}
              : { hopBudgetPerHumanTurn: input.hopBudgetPerHumanTurn }),
            ...(input.contextPolicy === undefined ? {} : { contextPolicy: input.contextPolicy }),
          })
          .pipe(Effect.mapError(toMcpFailure));
        roomId = created.room.id;
      }

      if (input.archived !== undefined) {
        yield* rooms
          .archiveRoom({ roomId, archived: input.archived })
          .pipe(Effect.mapError(toMcpFailure));
      }

      if (
        input.title !== undefined ||
        input.whiteboard !== undefined ||
        input.rules !== undefined ||
        input.preset !== undefined ||
        input.wakePolicy !== undefined ||
        input.hopBudgetPerHumanTurn !== undefined ||
        input.contextPolicy !== undefined ||
        input.paused !== undefined ||
        input.pauseReason !== undefined
      ) {
        if (
          existing !== null ||
          input.contextPolicy !== undefined ||
          input.paused !== undefined ||
          input.pauseReason !== undefined
        ) {
          yield* rooms
            .updateRoom({
              roomId,
              ...(input.title === undefined ? {} : { title: input.title }),
              ...(input.whiteboard === undefined ? {} : { whiteboard: input.whiteboard }),
              ...(input.rules === undefined ? {} : { rules: input.rules }),
              ...(input.preset === undefined ? {} : { preset: input.preset }),
              ...(input.wakePolicy === undefined ? {} : { wakePolicy: input.wakePolicy }),
              ...(input.hopBudgetPerHumanTurn === undefined
                ? {}
                : { hopBudgetPerHumanTurn: input.hopBudgetPerHumanTurn }),
              ...(input.contextPolicy === undefined ? {} : { contextPolicy: input.contextPolicy }),
              ...(input.paused === undefined ? {} : { paused: input.paused }),
              ...(input.pauseReason === undefined ? {} : { pauseReason: input.pauseReason }),
            })
            .pipe(Effect.mapError(toMcpFailure));
        }
      }

      if (input.leadLetCook !== undefined) {
        const snapshot = yield* rooms.getRoom({ roomId }).pipe(Effect.mapError(toMcpFailure));
        yield* rooms
          .updateSeat({
            roomId,
            seatId: snapshot.room.leadSeatId,
            letCook: input.leadLetCook,
          })
          .pipe(Effect.mapError(toMcpFailure));
      }

      if (input.updateSeat !== undefined) {
        const snapshot = yield* rooms.getRoom({ roomId }).pipe(Effect.mapError(toMcpFailure));
        const target = snapshot.seats.find(
          (s) => s.handle.toLowerCase() === input.updateSeat!.handle.toLowerCase(),
        );
        if (!target) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `Seat @${input.updateSeat.handle} not found in room.`,
          });
        }
        yield* rooms
          .updateSeat({
            roomId,
            seatId: target.seatId,
            ...(input.updateSeat.name === undefined ? {} : { name: input.updateSeat.name }),
            ...(input.updateSeat.responsibility === undefined
              ? {}
              : { responsibility: input.updateSeat.responsibility }),
            ...(input.updateSeat.writeScopePath === undefined
              ? {}
              : { writeScopePath: input.updateSeat.writeScopePath }),
            ...(input.updateSeat.letCook === undefined
              ? {}
              : { letCook: input.updateSeat.letCook }),
            ...(input.updateSeat.contextPolicy === undefined
              ? {}
              : { contextPolicy: input.updateSeat.contextPolicy }),
            ...(input.updateSeat.handoffCard === undefined
              ? {}
              : { handoffCard: input.updateSeat.handoffCard }),
          })
          .pipe(Effect.mapError(toMcpFailure));
      }

      if (input.addSeats !== undefined && input.addSeats.length > 0) {
        const registryOpt = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
        const providers = Option.isSome(registryOpt) ? yield* registryOpt.value.getProviders : [];
        const callerRecords = yield* threads
          .getThreadRecords(callerThreadId, [])
          .pipe(Effect.orElseSucceed(() => null));

        for (const spec of input.addSeats) {
          let modelSelection: ModelSelection | undefined;
          if (spec.threadId === undefined) {
            if (spec.modelSelection !== undefined) {
              const provider = providers.find(
                (p) => p.instanceId === spec.modelSelection!.instanceId,
              );
              if (provider === undefined) {
                return yield* new OrchestratorMcpFailure({
                  code: "provider_unavailable",
                  message: `Provider instance '${spec.modelSelection.instanceId}' not found.`,
                });
              }
              modelSelection = {
                instanceId: provider.instanceId,
                model: spec.modelSelection.model,
                ...(spec.modelSelection.options === undefined
                  ? {}
                  : { options: spec.modelSelection.options }),
              };
            } else if (callerRecords !== null) {
              modelSelection = callerRecords.thread.modelSelection;
            } else {
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: `modelSelection or threadId is required for @${spec.handle}.`,
              });
            }
          }

          yield* rooms
            .addSeat({
              roomId,
              handle: spec.handle,
              ...(spec.name === undefined ? {} : { name: spec.name }),
              ...(spec.responsibility === undefined ? {} : { responsibility: spec.responsibility }),
              ...(spec.environmentId === undefined ? {} : { environmentId: spec.environmentId }),
              ...(spec.targetProjectId === undefined
                ? {}
                : { targetProjectId: spec.targetProjectId }),
              workspaceMode: spec.workspaceMode ?? "read_only",
              ...(spec.writeScopePath === undefined ? {} : { writeScopePath: spec.writeScopePath }),
              ...(modelSelection === undefined ? {} : { modelSelection }),
              ...(spec.threadId === undefined ? {} : { threadId: spec.threadId }),
              ...(spec.initialPrompt === undefined ? {} : { initialPrompt: spec.initialPrompt }),
              actor: "agent",
            } as never)
            .pipe(Effect.mapError(toMcpFailure));
        }
      }

      if (input.removeHandle !== undefined) {
        const snapshot = yield* rooms.getRoom({ roomId }).pipe(Effect.mapError(toMcpFailure));
        const target = snapshot.seats.find(
          (s) => s.handle.toLowerCase() === input.removeHandle!.toLowerCase(),
        );
        if (!target) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `Seat @${input.removeHandle} not found in room.`,
          });
        }
        yield* rooms
          .removeSeat({ roomId, seatId: target.seatId })
          .pipe(Effect.mapError(toMcpFailure));
      }

      if (input.stopRoom === true) {
        yield* rooms.stopRoom({ roomId }).pipe(Effect.mapError(toMcpFailure));
      }

      const finalSnapshot = yield* rooms.getRoom({ roomId }).pipe(Effect.mapError(toMcpFailure));
      return {
        roomId: finalSnapshot.room.id,
        title: finalSnapshot.room.title,
        archived: finalSnapshot.room.archivedAt !== null,
        paused: finalSnapshot.room.pausedAt != null,
        pauseReason: finalSnapshot.room.pauseReason ?? null,
        directoryVersion: finalSnapshot.room.directoryVersion,
        wakePolicy: finalSnapshot.room.wakePolicy,
        hopBudgetPerHumanTurn: finalSnapshot.room.hopBudgetPerHumanTurn,
        seats: finalSnapshot.seats.map((s) => ({
          seatId: s.seatId,
          handle: s.handle,
          name: s.name,
          responsibility: s.responsibility,
          role: s.role,
          environmentId: s.environmentId,
          projectTitle: s.projectTitle,
          ...(s.environmentLabel === undefined ? {} : { environmentLabel: s.environmentLabel }),
          ...(s.environmentStatus === undefined ? {} : { environmentStatus: s.environmentStatus }),
          targetProjectId: s.targetProjectId,
          workspaceMode: s.workspaceMode,
          threadId: s.threadId,
          link: McpInvocationContext.threadLinkFor(
            { ...threadScope, environmentId: s.environmentId },
            s.threadId,
            `@${s.handle}`,
          ),
          letCook: s.letCook,
        })),
      };
    }),
  ),

  t3_room_read: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { room, seat, rooms } = yield* resolveCallerRoom("t3_room_read");
      const snapshot = yield* rooms
        .getRoom({
          roomId: room.id,
          ...(input.afterSeq === undefined ? {} : { afterSeq: input.afterSeq }),
          ...(input.brief ? { limit: 1 } : input.limit === undefined ? {} : { limit: input.limit }),
        })
        .pipe(Effect.mapError(toMcpFailure));

      const handleLower = seat.handle.toLowerCase();
      const visibleEntries = input.brief
        ? []
        : snapshot.entries
            .filter((entry) => !isRoomMilestone(entry))
            .filter(
              (entry) =>
                entry.visibility === "room" ||
                entry.fromSeatId === seat.seatId ||
                entry.fromHandle.toLowerCase() === handleLower ||
                entry.toHandles.some((h) => h.toLowerCase() === handleLower),
            );

      const callerSeatView = snapshot.seats.find((s) => s.seatId === seat.seatId);
      const hopLimit = snapshot.room.hopBudgetPerHumanTurn;
      const hopUsed = snapshot.room.hopsUsedSinceHuman;
      return {
        roomId: snapshot.room.id,
        title: snapshot.room.title,
        yourHandle: seat.handle,
        directoryVersion: snapshot.room.directoryVersion,
        ownerLastReadSeq: snapshot.room.ownerLastReadSeq,
        wakePolicy: snapshot.room.wakePolicy,
        hopBudget: {
          limit: hopLimit,
          used: hopUsed,
          remaining: Math.max(0, hopLimit - hopUsed),
        },
        lastBlockReason: snapshot.room.lastBlockReason ?? null,
        handoffCard: input.brief ? null : (callerSeatView?.handoffCard ?? seat.handoffCard ?? null),
        whiteboard: input.brief ? "" : snapshot.room.whiteboard,
        ...(input.brief && seat.role === "lead"
          ? { directorWork: yield* rooms.directorWork(seat) }
          : {}),
        seats: snapshot.seats.map((s) => ({
          handle: s.handle,
          name: s.name,
          role: s.role,
          environmentId: s.environmentId,
          projectTitle: s.projectTitle,
          ...(s.environmentLabel === undefined ? {} : { environmentLabel: s.environmentLabel }),
          ...(s.environmentStatus === undefined ? {} : { environmentStatus: s.environmentStatus }),
          responsibility: s.responsibility,
          targetProjectId: s.targetProjectId,
          workspaceMode: s.workspaceMode,
          state: s.state,
          pendingRequestCount: s.pendingRequestCount,
          threadId: s.threadId,
          letCook: s.letCook,
          unreadCount: s.unreadCount,
        })),
        entries: visibleEntries.map((e) => ({
          seq: e.seq,
          kind: e.kind,
          fromHandle: e.fromHandle,
          toHandles: [...e.toHandles],
          visibility: e.visibility,
          text: e.text,
          createdAt: e.createdAt,
        })),
        latestSeq: snapshot.latestSeq,
      };
    }),
  ),

  t3_room_post: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, room, rooms } = yield* resolveCallerRoom("t3_room_post");
      const result = yield* rooms
        .agentPost({
          roomId: room.id,
          callerThreadId: scope.thread.threadId,
          callerEnvironmentId: scope.environmentId,
          text: input.text,
          toHandles: input.toHandles,
          visibility: input.visibility,
          wakeMode: input.wake,
          ...(input.sourceRunId === undefined ? {} : { sourceRunId: input.sourceRunId }),
          ...(input.artifactRefs === undefined ? {} : { artifactRefs: input.artifactRefs }),
        })
        .pipe(Effect.mapError(toMcpFailure));
      return {
        seq: result.entry.seq,
        wokenHandles: [...result.wokenHandles],
        proposedHandles: [...result.proposedHandles],
        policyNote: result.policyNote,
      };
    }),
  ),

  t3_room_feed_lead: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, room, rooms } = yield* resolveCallerRoom("t3_room_feed_lead");
      const result = yield* rooms
        .agentFeedLead({
          roomId: room.id,
          callerThreadId: scope.thread.threadId,
          callerEnvironmentId: scope.environmentId,
          summary: input.summary,
          mode: input.mode,
          pinToWhiteboard: input.pinToWhiteboard,
          ...(input.sourceRunId === undefined ? {} : { sourceRunId: input.sourceRunId }),
          ...(input.artifactRefs === undefined ? {} : { artifactRefs: input.artifactRefs }),
        })
        .pipe(Effect.mapError(toMcpFailure));
      return {
        seq: result.entry.seq,
        appliedMode: result.appliedMode,
        wokenHandles: [...result.entry.wokenHandles],
        proposedHandles: [...result.entry.proposedWakeHandles],
      };
    }),
  ),

  t3_room_send_seat: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, room, rooms } = yield* resolveCallerRoom("t3_room_send_seat");
      const result = yield* rooms
        .agentSendSeat({
          roomId: room.id,
          callerThreadId: scope.thread.threadId,
          callerEnvironmentId: scope.environmentId,
          targetHandle: input.targetHandle,
          assignment: input.assignment,
          text: input.text,
          visibility: input.visibility,
          deliveryMode: input.deliveryMode,
        })
        .pipe(Effect.mapError(toMcpFailure));
      return {
        seq: result.entry.seq,
        targetHandle: result.targetHandle,
        targetEnvironmentId: result.targetEnvironmentId,
        targetThreadId: result.targetThreadId,
        woken: result.woken,
      };
    }),
  ),

  t3_room_handoff_seat: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { room, seat, rooms } = yield* resolveCallerRoom("t3_room_handoff_seat");
      if (seat.role !== "lead") {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only the room lead can trigger t3_room_handoff_seat.",
        });
      }
      const snapshot = yield* rooms
        .getRoom({ roomId: room.id })
        .pipe(Effect.mapError(toMcpFailure));
      const target = snapshot.seats.find(
        (s) => s.handle.toLowerCase() === input.targetHandle.toLowerCase(),
      );
      if (target === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "thread_not_found",
          message: `Seat @${input.targetHandle} not found in room.`,
        });
      }
      if (target.seatId === seat.seatId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The room lead cannot hand off itself via t3_room_handoff_seat.",
        });
      }
      const contextMode = input.contextMode ?? "handoff";
      const result = yield* rooms
        .handoffSeat({
          roomId: room.id,
          seatId: target.seatId,
          note: input.note,
          contextMode,
          ...(input.handoffCard === undefined ? {} : { handoffCard: input.handoffCard }),
          ...(input.artifactRefs === undefined ? {} : { artifactRefs: input.artifactRefs }),
          actor: "agent",
        } as never)
        .pipe(Effect.mapError(toMcpFailure));
      return {
        seatId: result.seatId,
        targetHandle: target.handle,
        contextGeneration: result.contextGeneration,
        status: result.status ?? "started",
        runId: result.runId ?? null,
        contextMode: result.contextMode ?? contextMode,
        seq: result.entry.seq,
      };
    }),
  ),

  t3_room_workflow: McpToolAccess.either(
    (input) => input.action === "get" || input.action === "list" || input.action === "resolve_seat",
    McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const { scope, room, rooms } = yield* resolveCallerRoom("t3_room_workflow");
        const storeOpt = yield* Effect.serviceOption(RoomStore.RoomStore);
        if (Option.isNone(storeOpt)) {
          return yield* unavailableRooms();
        }
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const bridge = yield* makeOptionalRoomWorkflowBridge({
          roomStore: storeOpt.value,
          localEnvironmentId: scope.environmentId,
          threads,
          onRoomUpdated: (roomId) =>
            rooms.notifyRoomUpdated(roomId).pipe(Effect.orElseSucceed(() => undefined)),
        });
        if (bridge === null) {
          return yield* new OrchestratorMcpFailure({
            code: "orchestration_error",
            message:
              'Workflows service is not mounted in this server runtime. Enable Settings → Labs → Workflows or set "workflowsEnabled": true in userdata/settings.json.',
          });
        }

        let data: unknown;
        if (input.action === "get") {
          if (!input.runId) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "get requires runId.",
            });
          }
          data = yield* bridge
            .getWorkflow({ roomId: room.id, runId: input.runId })
            .pipe(Effect.mapError(toMcpFailure));
        } else if (input.action === "list") {
          data = yield* bridge
            .listWorkflows({
              roomId: room.id,
              status: input.status as never,
              limit: input.limit,
            })
            .pipe(Effect.mapError(toMcpFailure));
        } else {
          if (!input.targetHandle) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "resolve_seat requires targetHandle.",
            });
          }
          data = yield* bridge
            .resolveStepTarget({
              roomId: room.id,
              handle: input.targetHandle,
              executionMode: input.executionMode,
            })
            .pipe(Effect.mapError(toMcpFailure));
        }
        return {
          action: input.action,
          roomId: room.id,
          data: data as never,
        };
      }),
    ),
    McpToolAccess.writesOwnerWork(
      "start, cancel, resume, or project linked room workflows",
      (input) =>
        Effect.gen(function* () {
          const { scope, room, rooms } = yield* resolveCallerRoom("t3_room_workflow");
          const storeOpt = yield* Effect.serviceOption(RoomStore.RoomStore);
          if (Option.isNone(storeOpt)) {
            return yield* unavailableRooms();
          }
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const bridge = yield* makeOptionalRoomWorkflowBridge({
            roomStore: storeOpt.value,
            localEnvironmentId: scope.environmentId,
            threads,
            onRoomUpdated: (roomId) =>
              rooms.notifyRoomUpdated(roomId).pipe(Effect.orElseSucceed(() => undefined)),
          });
          if (bridge === null) {
            return yield* new OrchestratorMcpFailure({
              code: "orchestration_error",
              message:
                'Workflows service is not mounted in this server runtime. Enable Settings → Labs → Workflows or set "workflowsEnabled": true in userdata/settings.json.',
            });
          }

          let data: unknown;
          if (input.action === "start") {
            if (!input.workflow || !input.idempotencyKey) {
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: "start requires workflow and idempotencyKey.",
              });
            }
            data = yield* bridge
              .startWorkflow({
                roomId: room.id,
                workflow: input.workflow,
                input: input.input ?? {},
                idempotencyKey: input.idempotencyKey,
                version: input.version,
                artifactRefs: input.artifactRefs,
              })
              .pipe(Effect.mapError(toMcpFailure));
          } else if (input.action === "pause") {
            if (!input.runId) {
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: "pause requires runId.",
              });
            }
            data = yield* bridge
              .pauseWorkflow({ roomId: room.id, runId: input.runId, reason: input.reason })
              .pipe(Effect.mapError(toMcpFailure));
          } else if (input.action === "resume") {
            if (!input.runId) {
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: "resume requires runId.",
              });
            }
            data = yield* bridge
              .resumeWorkflow({ roomId: room.id, runId: input.runId })
              .pipe(Effect.mapError(toMcpFailure));
          } else if (input.action === "cancel") {
            if (!input.runId) {
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: "cancel requires runId.",
              });
            }
            data = yield* bridge
              .cancelWorkflow({ roomId: room.id, runId: input.runId, reason: input.reason })
              .pipe(Effect.mapError(toMcpFailure));
          } else {
            if (!input.runId) {
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: "project requires runId.",
              });
            }
            data = yield* bridge
              .projectRunEvents({
                roomId: room.id,
                runId: input.runId,
                artifactRefs: input.artifactRefs,
              })
              .pipe(Effect.mapError(toMcpFailure));
          }

          return {
            action: input.action,
            roomId: room.id,
            data: data as never,
          };
        }),
    ),
  ),

  t3_room_peer_bind: McpToolAccess.writesEnvironment(
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        if (scope.client?.linked !== true) {
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "t3_room_peer_bind is reserved for linked peer environments.",
          });
        }
        const storeOpt = yield* Effect.serviceOption(RoomStore.RoomStore);
        if (Option.isNone(storeOpt)) {
          return yield* unavailableRooms();
        }
        const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
        if (input.action === "unbind") {
          yield* storeOpt.value
            .removeRemoteBinding({
              environmentId: scope.environmentId,
              threadId: input.threadId,
            })
            .pipe(Effect.mapError(toMcpFailure));
          return { ok: true, bound: false };
        }
        if (input.action === "set_active") {
          const updated = yield* storeOpt.value
            .setRemoteBindingActive({
              environmentId: scope.environmentId,
              threadId: input.threadId,
              isActive: input.isActive !== false,
              now,
            })
            .pipe(Effect.mapError(toMcpFailure));
          return { ok: true, bound: updated && input.isActive !== false };
        }
        if (
          input.ownerEnvironmentId === undefined ||
          input.roomId === undefined ||
          input.seatId === undefined ||
          input.role === undefined ||
          input.handle === undefined
        ) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "bind requires ownerEnvironmentId, roomId, seatId, role, and handle.",
          });
        }
        yield* storeOpt.value
          .upsertRemoteBinding({
            environmentId: scope.environmentId,
            threadId: input.threadId,
            ownerEnvironmentId: input.ownerEnvironmentId,
            roomId: input.roomId,
            seatId: input.seatId,
            role: input.role,
            handle: input.handle,
            leadHandle: input.leadHandle ?? "lead",
            isActive: input.isActive ?? true,
            now,
          })
          .pipe(Effect.mapError(toMcpFailure));
        return { ok: true, bound: input.isActive !== false };
      }),
    { linkedCallers: "allowed" },
  ),

  t3_room_peer_seat_state: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      if (scope.client?.linked !== true) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "t3_room_peer_seat_state is reserved for linked peer environments.",
        });
      }
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const records = yield* threads
        .getThreadRecords(
          input.threadId,
          [
            "runs",
            "messages",
            "providerThreads",
            "providerTurns",
            "runtimeRequests",
            "turnItems",
            "subagents",
          ],
          {
            runtimeRequestStatuses: seatStatusFilter.runtimeRequestStatuses,
            subagentStatuses: seatStatusFilter.subagentStatuses,
            turnItemStatuses: seatStatusFilter.turnItemStatuses,
            ...(input.clientRequestId === undefined ? { messageIds: [] } : {}),
          },
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: `Failed to read remote seat records: ${cause instanceof Error ? cause.message : String(cause)}`,
              }),
          ),
        );
      if (records === null || records.thread.deletedAt !== null) {
        return yield* new OrchestratorMcpFailure({
          code: "thread_not_found",
          message: `Thread ${input.threadId} not found.`,
        });
      }

      const activePt =
        records.thread.activeProviderThreadId !== undefined
          ? records.thread.activeProviderThreadId === null
            ? null
            : (records.providerThreads.find(
                (pt) => pt.id === records.thread.activeProviderThreadId,
              ) ?? null)
          : (records.providerThreads.find((pt) => pt.status !== "closed") ??
            records.providerThreads.at(-1) ??
            null);
      const activeProviderThreadId = activePt?.id ?? null;

      const pendingRequests = records.runtimeRequests.filter(isOwnerRequest).map((req) => ({
        requestId: String(req.id),
        kind: req.kind === "user_input" ? ("user_input" as const) : ("approval" as const),
        title: req.kind === "user_input" ? "Waiting for answer" : `Approval required (${req.kind})`,
      }));

      let contextUsage: {
        readonly providerThreadId: string;
        readonly turnOrdinal: number | null;
        readonly usedTokens: number | null;
        readonly maxTokens: number | null;
      } | null = null;
      if (activePt !== null) {
        const turnsForActive = (records.providerTurns ?? []).filter(
          (t) => t.providerThreadId === activePt.id,
        );
        const latestTurn = [...turnsForActive]
          .sort((a, b) => a.ordinal - b.ordinal)
          .reverse()
          .find((t) => t.tokenUsage?.usedTokens != null);
        if (latestTurn?.tokenUsage?.usedTokens != null) {
          contextUsage = {
            providerThreadId: activePt.id,
            turnOrdinal: latestTurn.ordinal,
            usedTokens: Math.max(0, Math.round(latestTurn.tokenUsage.usedTokens)),
            maxTokens:
              typeof latestTurn.tokenUsage.maxTokens === "number" &&
              latestTurn.tokenUsage.maxTokens > 0
                ? Math.round(latestTurn.tokenUsage.maxTokens)
                : null,
          };
        } else if (activePt.contextUsage != null) {
          contextUsage = {
            providerThreadId: activePt.id,
            turnOrdinal: null,
            usedTokens:
              typeof activePt.contextUsage.usedTokens === "number"
                ? Math.max(0, Math.round(activePt.contextUsage.usedTokens))
                : null,
            maxTokens:
              typeof activePt.contextUsage.maxTokens === "number" &&
              activePt.contextUsage.maxTokens > 0
                ? Math.round(activePt.contextUsage.maxTokens)
                : null,
          };
        }
      }

      const afterMs = input.afterCompletedAt ? Date.parse(input.afterCompletedAt) : NaN;
      const limit = Math.min(50, Math.max(1, input.limit ?? 20));
      const completedRuns = [...records.runs]
        .filter(
          (
            run,
          ): run is typeof run & {
            readonly status: RoomRunStatus;
          } =>
            run.status === "completed" || run.status === "failed" || run.status === "interrupted",
        )
        .filter((run) => {
          if (!Number.isFinite(afterMs) || run.completedAt === null) return true;
          const completedMs = DateTime.toEpochMillis(run.completedAt);
          return !Number.isFinite(completedMs) || completedMs >= afterMs;
        })
        .sort((a, b) => a.ordinal - b.ordinal)
        .slice(-limit)
        .map((run) => ({
          runId: run.id,
          status: run.status,
          completedAt:
            run.completedAt === null ? null : IsoDateTime.make(DateTime.formatIso(run.completedAt)),
        }));

      let expectedMessageId: string | undefined;
      if (input.clientRequestId !== undefined) {
        if (threads.sentMessageId) {
          for (const operation of ["thread-send", "thread-send-attachments"]) {
            expectedMessageId = yield* threads.sentMessageId(
              stableCommandId({ scope, operation, requestKey: input.clientRequestId }),
              input.threadId,
            );
            if (expectedMessageId) break;
          }
        }
        expectedMessageId ??= `${input.clientRequestId}:msg`;
      }
      const matchedMessage =
        expectedMessageId !== undefined && Array.isArray(records.messages)
          ? records.messages.find((m) => m.id === expectedMessageId)
          : undefined;
      const matchedTracked =
        input.trackedRunId !== undefined
          ? records.runs.find((run) => run.id === input.trackedRunId)
          : matchedMessage?.runId != null
            ? records.runs.find((run) => run.id === matchedMessage.runId)
            : expectedMessageId !== undefined
              ? records.runs.find((run) => run.userMessageId === expectedMessageId)
              : undefined;

      const projected = yield* projectActivity(threads, records, scope.environmentId);
      // A short-lived delegation can start and finish between peer synchronizations.
      const rounds = new Set(completedRuns.map((run) => run.runId));
      if (projected.activity.activeRunId) rounds.add(projected.activity.activeRunId);
      const recent =
        input.afterCompletedAt && rounds.size
          ? yield* threads
              .getThreadRecords(input.threadId, ["subagents"], { subagentRunIds: [...rounds] })
              .pipe(Effect.orElseSucceed(() => null))
          : null;
      const milestones = [...rounds].flatMap((runId) => {
        const jobs =
          recent?.subagents.filter(
            (job) =>
              job.runId === runId &&
              job.status !== "idle" &&
              (!job.completedAt || DateTime.toEpochMillis(job.completedAt) >= afterMs),
          ) ?? [];
        if (!jobs.length) return [];
        const phases = new Set<ReturnType<typeof milestonePhase>>(["started"]);
        const finished = !jobs.some((job) => milestonePhase(job.status) === "started");
        for (const job of jobs) phases.add(milestonePhase(job.status));
        if (jobs.length > 1 && finished) phases.add("settled");
        return [...phases].map((phase) => ({ runId, phase }));
      });
      return {
        activity: projected.activity,
        runStatus: projected.status,
        milestones,
        threadId: records.thread.id,
        activeProviderThreadId,
        pendingRequests,
        contextUsage,
        completedRuns,
        trackedRun: matchedTracked
          ? {
              runId: matchedTracked.id,
              status: matchedTracked.status,
              providerThreadId: activeProviderThreadId,
            }
          : null,
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof RoomToolkit.tools>;

export const layer = McpToolAccess.toLayer(RoomToolkit, handlers);
