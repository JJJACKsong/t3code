import * as C from "@t3tools/contracts";
import * as Effect from "effect/Effect";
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
  const sender = scope.client?.linked === true ? scope.client.senderThread : undefined;
  if (requireThread && !scope.thread && !sender)
    return yield* new C.OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Claiming a task requires a calling thread context.",
    });
  const engine = yield* Orchestrator.OrchestratorV2;
  const thread = scope.thread
    ? yield* engine.getThreadShell(scope.thread.threadId).pipe(
        Effect.mapError(
          () =>
            new C.OrchestratorMcpFailure({
              code: "orchestration_error",
              message: "Could not read the calling thread.",
            }),
        ),
      )
    : null;
  return {
    actor: "agent" as const,
    envId: scope.thread ? scope.environmentId : (sender?.environmentId ?? scope.environmentId),
    threadId: scope.thread?.threadId ?? sender?.threadId ?? "",
    threadTitle: scope.thread ? (thread?.title ?? "") : (sender?.title ?? ""),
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
});
