import * as AuthContract from "@t3tools/contracts/auth";
import * as BaseSchemasContract from "@t3tools/contracts/baseSchemas";
import * as TaskboardContract from "@t3tools/contracts/taskboard";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as Rooms from "../room/RoomStore.ts";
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

  const board = scopes.includes(AuthContract.AuthOrchestrationReadScope)
    ? withRemoteWork(
        local,
        engine,
        yield* environment.getEnvironmentId,
        Option.getOrUndefined(yield* Effect.serviceOption(Rooms.RoomStore)),
      )
    : local;
  return relayFor(scopes, { local: board, environment, links, peers, engine });
});

const isThreadId = Schema.is(BaseSchemasContract.ThreadId);

// Only the Director's own read-authorized WS clients see these previews. No new board
// events, no reverse peer grant, and no worker output in the next relay prompt.
export function withRemoteWork(
  local: Taskboard.TaskboardService["Service"],
  engine: Pick<Orchestrator.OrchestratorV2Shape, "getThreadRecords" | "streamReactorEvents">,
  host: BaseSchemasContract.EnvironmentId,
  rooms?: Pick<Rooms.RoomStoreShape, "directorSources">,
): Taskboard.TaskboardService["Service"] {
  const get: Taskboard.TaskboardService["Service"]["get"] = Effect.fn("Taskboard.remoteWork")(
    function* (input) {
      const detail = yield* local.get(input);
      const { task } = detail;
      const parent = task.currentThreadId.trim();
      if (!parent || !isThreadId(parent)) return detail;
      const claim = detail.events.findLast((e) => e.kind === "claim" || e.kind === "handoff");
      if (claim?.envId && claim.envId !== host) return detail;
      const sources =
        rooms && claim?.envId === host && claim.threadId === parent
          ? yield* rooms.directorSources(host, parent, task.id).pipe(Effect.orElseSucceed(() => []))
          : [];
      const remoteWork: TaskboardContract.TaskboardRemoteWork[] = [];
      for (const threadId of [parent, ...sources]) {
        const records = yield* engine
          .getThreadRecords(threadId, ["subagents"], {
            remoteBoardBinding: { taskId: task.id, environmentId: host },
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (!records || records.thread.deletedAt !== null) continue;
        for (const child of records.subagents) {
          const remote = child.remoteChild;
          if (!remote || child.taskboardTaskId !== task.id || child.taskboardEnvironmentId !== host)
            continue;
          const question = child.result === null && remote.waitingForInput === true;
          const summary = child.result ?? child.progress ?? "";
          remoteWork.push({
            id: child.id,
            ...(question && remote.pendingRequests
              ? { pendingRequests: remote.pendingRequests }
              : {}),
            ...(child.startedAt ? { startedAt: DateTime.formatIso(child.startedAt) } : {}),
            ...(child.completedAt ? { completedAt: DateTime.formatIso(child.completedAt) } : {}),
            ...(remote.stoppedThere === undefined ? {} : { stoppedThere: remote.stoppedThere }),
            environmentId: remote.environmentId,
            threadId: remote.threadId,
            runId: child.remoteResultRunId ?? remote.runId,
            label: remote.label,
            status: question ? "waiting" : child.status,
            summary: summary.length > 1600 ? summary.slice(0, 1599) + "…" : summary,
            updatedAt: DateTime.formatIso(child.updatedAt),
          });
        }
      }
      const active = (work: TaskboardContract.TaskboardRemoteWork) =>
        Number(["pending", "running", "waiting"].includes(work.status));
      remoteWork.sort(
        (a, b) =>
          active(b) - active(a) ||
          (b.startedAt ?? b.updatedAt).localeCompare(a.startedAt ?? a.updatedAt) ||
          b.id.localeCompare(a.id),
      );
      return remoteWork.length ? { ...detail, remoteWork } : detail;
    },
  );
  return {
    ...local,
    get,
    subscribe: () =>
      Stream.suspend(() => {
        // Reuse the board snapshot as the existing detail-query refresh trigger. Never
        // advance the persisted revision for a read-only change.
        let latest: TaskboardContract.TaskboardSnapshot | undefined;
        const changes = engine.streamReactorEvents("lifecycle").pipe(
          Stream.filter((event) => {
            if (event.type !== "subagent.updated") return false;
            const child = event.payload;
            return (
              child.remoteChild !== undefined &&
              child.taskboardEnvironmentId === host &&
              latest?.tasks.some(
                (t) =>
                  t.id === child.taskboardTaskId &&
                  (rooms !== undefined || t.currentThreadId === event.threadId),
              ) === true
            );
          }),
          Stream.map(() => null),
          Stream.catch(() => Stream.empty),
        );
        return Stream.merge(local.subscribe(), changes).pipe(
          Stream.map((snapshot) => {
            if (snapshot) latest = snapshot;
            return latest;
          }),
          Stream.filter(
            (value): value is TaskboardContract.TaskboardSnapshot => value !== undefined,
          ),
        );
      }),
  };
}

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
                    : cause.message.startsWith("Taskboard revision conflict")
                      ? "revision_conflict"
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
