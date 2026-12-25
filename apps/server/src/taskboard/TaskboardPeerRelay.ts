import * as AuthContract from "@t3tools/contracts/auth";
import * as BaseSchemasContract from "@t3tools/contracts/baseSchemas";
import * as TaskboardContract from "@t3tools/contracts/taskboard";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as Taskboard from "./TaskboardService.ts";

// The WS adapter keeps its local stream; a peer only supports request/response MCP tools.
export const make = Effect.fn("TaskboardPeerRelay.make")(function* (
  scopes: ReadonlyArray<AuthContract.AuthEnvironmentScope>,
) {
  const local = yield* Taskboard.TaskboardService;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const links = yield* PeerLinks.PeerLinks;
  const peers = yield* PeerMcpClient.PeerMcpClient;
  const engine = yield* Orchestrator.OrchestratorV2;

  return relayFor(scopes, { local, environment, links, peers, engine });
});

export function relayFor(
  scopes: ReadonlyArray<AuthContract.AuthEnvironmentScope>,
  {
    local,
    environment,
    links,
    peers,
    engine,
  }: {
    local: Taskboard.TaskboardService["Service"];
    environment: Pick<ServerEnvironment.ServerEnvironment["Service"], "getEnvironmentId">;
    links: Pick<PeerLinks.PeerLinks["Service"], "get">;
    peers: PeerMcpClient.PeerMcpClient["Service"];
    engine: Pick<Orchestrator.OrchestratorV2Shape, "getThreadShell">;
  },
) {
  const route = <
    I extends { readonly targetEnvironmentId?: BaseSchemasContract.EnvironmentId | undefined },
    A,
  >(
    operation: string,
    tool: string | undefined,
    write: boolean,
    success: Schema.Decoder<A>,
    here: (input: I) => Effect.Effect<A, TaskboardContract.TaskboardError>,
  ) =>
    Effect.fn(`TaskboardPeerRelay.${operation}`)(function* (input: I) {
      const { targetEnvironmentId, ...args } = input;
      if (targetEnvironmentId === undefined) return yield* here(input);
      const environmentId = yield* environment.getEnvironmentId;
      if (targetEnvironmentId === environmentId) return yield* here(input);
      const required = write
        ? AuthContract.AuthOrchestrationOperateScope
        : AuthContract.AuthOrchestrationReadScope;
      if (!scopes.includes(required))
        return yield* new TaskboardContract.TaskboardError({ reason: "forbidden" });
      const link = yield* links
        .get(targetEnvironmentId)
        .pipe(
          Effect.mapError(
            (cause) => new TaskboardContract.TaskboardError({ reason: "unreachable", cause }),
          ),
        );
      if (Option.isNone(link))
        return yield* new TaskboardContract.TaskboardError({ reason: "unreachable" });
      if (write && link.value.access === "read-only")
        return yield* new TaskboardContract.TaskboardError({ reason: "forbidden" });
      if (tool === undefined)
        return yield* new TaskboardContract.TaskboardError({
          reason: "unsupported_remote_operation",
        });

      const context = args as TaskboardContract.TaskboardEventContext;
      // Only this server's thread projection can supply the forwarded caller's identity.
      const thread = context.threadId
        ? yield* engine
            .getThreadShell(BaseSchemasContract.ThreadId.make(context.threadId))
            .pipe(
              Effect.mapError(
                (cause) => new TaskboardContract.TaskboardError({ reason: "invalid_input", cause }),
              ),
            )
        : undefined;
      if (context.threadId && !thread)
        return yield* new TaskboardContract.TaskboardError({ reason: "invalid_input" });
      const {
        actor: _actor,
        envId: _envId,
        threadId: _threadId,
        threadTitle: _title,
        ...parameters
      } = context;
      return yield* peers
        .call({
          environmentId: targetEnvironmentId,
          tool,
          arguments: parameters,
          limits: {
            runtimeMode:
              link.value.access === "read-only" ? "approval-required" : link.value.access,
            interactionMode: "default",
          },
          ...(thread == null
            ? {}
            : { sender: { environmentId, threadId: thread.id, title: thread.title } }),
          success,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new TaskboardContract.TaskboardError({
                reason:
                  cause.code === "capability_denied"
                    ? "forbidden"
                    : cause.code === "invalid_request"
                      ? "invalid_input"
                      : "unreachable",
                cause,
              }),
          ),
        );
    });
  return Taskboard.TaskboardService.of({
    subscribe: local.subscribe,
    list: route("list", "taskboard_list", false, TaskboardContract.TaskboardSnapshot, local.list),
    activity: route(
      "activity",
      undefined,
      false,
      TaskboardContract.TaskboardActivityPage,
      local.activity,
    ),
    get: route("get", "taskboard_show", false, TaskboardContract.TaskboardDetail, local.get),
    create: route(
      "create",
      "taskboard_create",
      true,
      TaskboardContract.TaskboardDetail,
      local.create,
    ),
    claim: route("claim", "taskboard_claim", true, TaskboardContract.TaskboardDetail, local.claim),
    commit: route(
      "commit",
      "taskboard_commit",
      true,
      TaskboardContract.TaskboardDetail,
      local.commit,
    ),
    note: route("note", "taskboard_note", true, TaskboardContract.TaskboardDetail, local.note),
    park: route("park", "taskboard_park", true, TaskboardContract.TaskboardDetail, local.park),
    close: route("close", "taskboard_close", true, TaskboardContract.TaskboardDetail, local.close),
    reopen: route(
      "reopen",
      "taskboard_reopen",
      true,
      TaskboardContract.TaskboardDetail,
      local.reopen,
    ),
    update: route("update", undefined, true, TaskboardContract.TaskboardDetail, local.update),
    reorder: route("reorder", undefined, true, TaskboardContract.TaskboardDetail, local.reorder),
    delete: route("delete", undefined, true, Schema.Void, local.delete),
    linkAdd: route("linkAdd", undefined, true, TaskboardContract.TaskboardDetail, local.linkAdd),
    linkRemove: route(
      "linkRemove",
      undefined,
      true,
      TaskboardContract.TaskboardDetail,
      local.linkRemove,
    ),
  });
}
