import * as C from "@t3tools/contracts";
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
  scopes: ReadonlyArray<C.AuthEnvironmentScope>,
) {
  const local = yield* Taskboard.TaskboardService;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const links = yield* PeerLinks.PeerLinks;
  const peers = yield* PeerMcpClient.PeerMcpClient;
  const engine = yield* Orchestrator.OrchestratorV2;

  return relayFor(scopes, { local, environment, links, peers, engine });
});

export function relayFor(
  scopes: ReadonlyArray<C.AuthEnvironmentScope>,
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
  const route = <I extends { readonly targetEnvironmentId?: C.EnvironmentId | undefined }, A>(
    operation: string,
    tool: string | undefined,
    write: boolean,
    success: Schema.Decoder<A>,
    here: (input: I) => Effect.Effect<A, C.TaskboardError>,
  ) =>
    Effect.fn(`TaskboardPeerRelay.${operation}`)(function* (input: I) {
      const { targetEnvironmentId, ...args } = input;
      if (targetEnvironmentId === undefined) return yield* here(input);
      const environmentId = yield* environment.getEnvironmentId;
      if (targetEnvironmentId === environmentId) return yield* here(input);
      const required = write ? C.AuthOrchestrationOperateScope : C.AuthOrchestrationReadScope;
      if (!scopes.includes(required)) return yield* new C.TaskboardError({ reason: "forbidden" });
      const link = yield* links
        .get(targetEnvironmentId)
        .pipe(Effect.mapError((cause) => new C.TaskboardError({ reason: "unreachable", cause })));
      if (Option.isNone(link)) return yield* new C.TaskboardError({ reason: "unreachable" });
      if (write && link.value.access === "read-only")
        return yield* new C.TaskboardError({ reason: "forbidden" });
      if (tool === undefined)
        return yield* new C.TaskboardError({ reason: "unsupported_remote_operation" });

      const context = args as C.TaskboardEventContext;
      // Only this server's thread projection can supply the forwarded caller's identity.
      const thread = context.threadId
        ? yield* engine
            .getThreadShell(C.ThreadId.make(context.threadId))
            .pipe(
              Effect.mapError((cause) => new C.TaskboardError({ reason: "invalid_input", cause })),
            )
        : undefined;
      if (context.threadId && !thread)
        return yield* new C.TaskboardError({ reason: "invalid_input" });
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
              new C.TaskboardError({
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
    list: route("list", "taskboard_list", false, C.TaskboardSnapshot, local.list),
    get: route("get", "taskboard_show", false, C.TaskboardDetail, local.get),
    create: route("create", "taskboard_create", true, C.TaskboardDetail, local.create),
    claim: route("claim", "taskboard_claim", true, C.TaskboardDetail, local.claim),
    commit: route("commit", "taskboard_commit", true, C.TaskboardDetail, local.commit),
    note: route("note", "taskboard_note", true, C.TaskboardDetail, local.note),
    park: route("park", "taskboard_park", true, C.TaskboardDetail, local.park),
    close: route("close", "taskboard_close", true, C.TaskboardDetail, local.close),
    reopen: route("reopen", "taskboard_reopen", true, C.TaskboardDetail, local.reopen),
    update: route("update", undefined, true, C.TaskboardDetail, local.update),
    reorder: route("reorder", undefined, true, C.TaskboardDetail, local.reorder),
    delete: route("delete", undefined, true, Schema.Void, local.delete),
    linkAdd: route("linkAdd", undefined, true, C.TaskboardDetail, local.linkAdd),
    linkRemove: route("linkRemove", undefined, true, C.TaskboardDetail, local.linkRemove),
  });
}
