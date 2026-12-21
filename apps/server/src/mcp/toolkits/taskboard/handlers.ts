import * as C from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RoomStore from "../../../room/RoomStore.ts";
import * as Taskboard from "../../../taskboard/TaskboardService.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { TaskboardToolkit } from "./tools.ts";

const mapError = (error: C.TaskboardError) =>
  new C.OrchestratorMcpFailure({
    code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });
const caller = Effect.fn("TaskboardMcp.caller")(function* (requireThread = false) {
  const scope = yield* Invocation.McpInvocationContext;
  if (scope.thread?.subagent === true)
    return yield* new C.OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Subagents cannot write taskboard records; the main session owns the task timeline.",
    });
  if (scope.thread) {
    const engine = yield* Orchestrator.OrchestratorV2;
    const thread = yield* engine.getThreadShell(scope.thread.threadId).pipe(
      Effect.tapError((cause) =>
        Effect.logDebug("taskboard caller thread lookup failed", {
          threadId: scope.thread?.threadId,
          cause,
        }),
      ),
      Effect.mapError(
        () =>
          new C.OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Could not read the calling thread.",
          }),
      ),
    );
    if (thread === null || thread.deletedAt !== null) {
      return yield* new C.OrchestratorMcpFailure({
        code: "thread_not_found",
        message: "The calling thread could not be verified for taskboard writes.",
      });
    }
    if (C.isDelegatedAppThread(thread)) {
      return yield* new C.OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "Subagents cannot write taskboard records; the main session owns the task timeline.",
      });
    }
    if (scope.roomMembership !== undefined && !scope.roomMembership.isLead) {
      return yield* new C.OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Non-lead project room seat @${scope.roomMembership.handle} cannot modify the TaskBoard. Send your findings to room lead @${scope.roomMembership.leadHandle} to claim or update tasks.`,
      });
    }
    const roomStore = yield* Effect.serviceOption(RoomStore.RoomStore);
    if (Option.isSome(roomStore)) {
      const nonLead = yield* roomStore.value
        .findActiveNonLeadSeat(thread.id)
        .pipe(Effect.orElseSucceed(() => null));
      if (nonLead !== null) {
        return yield* new C.OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Non-lead project room seat @${nonLead.seat.handle} cannot modify the TaskBoard. Send your findings to room lead @${nonLead.leadHandle} to claim or update tasks.`,
        });
      }
    }
    return {
      actor: "agent" as const,
      envId: scope.environmentId,
      threadId: thread.id,
      threadTitle: thread.title,
    };
  }
  if (!scope.client) {
    return yield* new C.OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Taskboard writes require a verified main thread or authenticated client.",
    });
  }
  const sender = scope.client.linked === true ? scope.client.senderThread : undefined;
  if (requireThread && !sender)
    return yield* new C.OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Claiming a task requires a calling thread context.",
    });
  return {
    actor: "agent" as const,
    envId: sender?.environmentId ?? scope.environmentId,
    threadId: sender?.threadId ?? "",
    threadTitle: sender?.title ?? "",
  };
});
export const layer = McpToolAccess.toLayer(TaskboardToolkit, {
  taskboard_list: McpToolAccess.reads((input) =>
    Taskboard.TaskboardService.pipe(
      Effect.flatMap((service) => service.list(input)),
      Effect.mapError(mapError),
    ),
  ),
  taskboard_show: McpToolAccess.reads((input) =>
    Taskboard.TaskboardService.pipe(
      Effect.flatMap((service) => service.get(input)),
      Effect.mapError(mapError),
    ),
  ),
  taskboard_create: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const context = yield* caller(false);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.create({ ...input, ...context }).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
  taskboard_claim: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const context = yield* caller(true);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.claim({ ...input, ...context }).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
  taskboard_commit: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const context = yield* caller(false);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.commit({ ...input, ...context }).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
  taskboard_note: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const context = yield* caller(false);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.note({ ...input, ...context }).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
  taskboard_park: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const context = yield* caller(false);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.park({ ...input, ...context }).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
  taskboard_close: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const context = yield* caller(false);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.close({ ...input, ...context }).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
  taskboard_reopen: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const context = yield* caller(false);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.reopen({ ...input, ...context }).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
  taskboard_link_add: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        yield* caller(false);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.linkAdd(input).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
  taskboard_link_remove: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        yield* caller(false);
        const service = yield* Taskboard.TaskboardService;
        return yield* service.linkRemove(input).pipe(Effect.mapError(mapError));
      }),
    { linkedCallers: "allowed" },
  ),
});
