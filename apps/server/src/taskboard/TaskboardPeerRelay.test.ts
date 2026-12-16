import { expect, it } from "@effect/vitest";
import * as C from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Environment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as Testkit from "../mcp/McpToolAccess.testkit.ts";
import * as Links from "../peer/PeerLinks.ts";
import * as Peers from "../peer/PeerMcpClient.ts";
import * as Relay from "./TaskboardPeerRelay.ts";
import * as Service from "./TaskboardService.ts";
import * as Store from "./TaskboardStore.ts";

const host = C.EnvironmentId.make("host");
const target = C.EnvironmentId.make("peer");
const grants = [C.AuthOrchestrationReadScope, C.AuthOrchestrationOperateScope];
const decodeLegacySnapshot = Schema.decodeUnknownEffect(C.TaskboardSnapshot);
const decodeLegacyDetail = Schema.decodeUnknownEffect(C.TaskboardDetail);
const localLayer = Service.layer.pipe(Layer.provide(Store.layerFromPath(":memory:")));
const run = (
  options: {
    access?: C.AuthMcpClientAccess;
    unreachable?: boolean;
    missing?: boolean;
    disabled?: boolean;
  } = {},
) => {
  const calls: Array<{
    tool: string;
    arguments: Record<string, unknown>;
    limits: Peers.PeerCallLimits;
    sender?: C.OrchestrationV2LinkedSender;
  }> = [];
  const layer = Layer.mergeAll(
    localLayer,
    Layer.mock(Environment.ServerEnvironment)({ getEnvironmentId: Effect.succeed(host) }),
    Layer.mock(Orchestrator.OrchestratorV2)({
      getThreadShell: (id) =>
        Effect.succeed({ ...Testkit.liveThreadShell(id), title: "Verified title" }),
    }),
    Layer.mock(Links.PeerLinks)({
      enabled: Effect.succeed(!options.disabled),
      get: () =>
        Effect.succeed(
          options.missing
            ? Option.none()
            : Option.some({
                environmentId: target,
                access: options.access ?? "auto-accept-edits",
              } as C.PeerLink),
        ),
    }),
    Layer.mock(Peers.PeerMcpClient)({
      call: (input) =>
        Effect.gen(function* () {
          calls.push(input);
          if (options.unreachable)
            return yield* new C.OrchestratorMcpFailure({
              code: "orchestration_error",
              message: "offline",
            });
          const local = yield* Service.TaskboardService;
          const result =
            input.tool === "taskboard_list"
              ? yield* local.list(input.arguments)
              : input.tool === "taskboard_show"
                ? yield* local.get(input.arguments as C.TaskboardRef)
                : yield* local.create({ title: String(input.arguments.title ?? "remote") });
          return result;
        }).pipe(
          Effect.provide(localLayer),
          Effect.flatMap(Schema.decodeEffect(input.success)),
          Effect.mapError(
            () => new C.OrchestratorMcpFailure({ code: "orchestration_error", message: "offline" }),
          ),
        ),
    }),
  );
  return { calls, layer };
};

it.effect("passes local and explicit-host operations through without using a peer", () => {
  const { layer, calls } = run();
  return Effect.gen(function* () {
    const relay = yield* Relay.make(grants);
    const detail = yield* relay.create({ title: "local", targetEnvironmentId: host });
    expect((yield* relay.get({ id: detail.task.id })).task.title).toBe("local");
    expect((yield* relay.list({ targetEnvironmentId: host })).tasks).toHaveLength(1);
    expect((yield* relay.subscribe().pipe(Stream.take(1), Stream.runCollect))[0]?.revision).toBe(1);
    yield* relay.delete({ id: detail.task.id, targetEnvironmentId: host });
    expect(calls).toEqual([]);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "forwards typed reads and all supported writes with link limits and verified sender",
  () => {
    const { layer, calls } = run();
    return Effect.gen(function* () {
      const relay = yield* Relay.make(grants);
      const detail = yield* relay.create({ title: "remote", targetEnvironmentId: target });
      expect((yield* relay.list({ targetEnvironmentId: target })).tasks).toHaveLength(1);
      expect(
        (yield* relay.get({ id: detail.task.id, targetEnvironmentId: target })).task.title,
      ).toBe("remote");
      const ref = { id: detail.task.id, targetEnvironmentId: target };
      yield* relay.claim({
        ...ref,
        threadId: "local-thread",
        threadTitle: "forged",
        envId: "forged",
      });
      yield* relay.commit({ ...ref, message: "step" });
      yield* relay.note({ ...ref, message: "note" });
      yield* relay.park(ref);
      yield* relay.close({ ...ref, summary: "done" });
      yield* relay.reopen(ref);
      expect(calls.map((call) => call.tool)).toEqual([
        "taskboard_create",
        "taskboard_list",
        "taskboard_show",
        "taskboard_claim",
        "taskboard_commit",
        "taskboard_note",
        "taskboard_park",
        "taskboard_close",
        "taskboard_reopen",
      ]);
      expect(calls[3]?.sender).toEqual({
        environmentId: host,
        threadId: "local-thread",
        title: "Verified title",
      });
      for (const call of calls) {
        expect(call.limits).toEqual({
          runtimeMode: "auto-accept-edits",
          interactionMode: "default",
        });
        expect(call.arguments).not.toHaveProperty("targetEnvironmentId");
        expect(call.arguments).not.toHaveProperty("actor");
        expect(call.arguments).not.toHaveProperty("envId");
      }
    }).pipe(Effect.provide(layer));
  },
);

it.effect("allows reads over read-only links but rejects writes before any remote call", () => {
  const { layer, calls } = run({ access: "read-only" });
  return Effect.gen(function* () {
    const relay = yield* Relay.make(grants);
    yield* relay.list({ targetEnvironmentId: target });
    expect(calls[0]?.limits.runtimeMode).toBe("approval-required");
    expect(
      (yield* Effect.flip(relay.create({ title: "no", targetEnvironmentId: target }))).reason,
    ).toBe("forbidden");
    expect((yield* Effect.flip(relay.delete({ id: 1, targetEnvironmentId: target }))).reason).toBe(
      "forbidden",
    );
    expect(calls).toHaveLength(1);
  }).pipe(Effect.provide(layer));
});

it.effect("intersects WS scopes with link access and rejects unsupported remote mutations", () => {
  const { layer, calls } = run({ access: "full-access" });
  return Effect.gen(function* () {
    const readOnly = yield* Relay.make([C.AuthOrchestrationReadScope]);
    expect(
      (yield* Effect.flip(readOnly.note({ id: 1, message: "no", targetEnvironmentId: target })))
        .reason,
    ).toBe("forbidden");
    const denied = yield* Relay.make([]);
    expect((yield* Effect.flip(denied.list({ targetEnvironmentId: target }))).reason).toBe(
      "forbidden",
    );
    const relay = yield* Relay.make(grants);
    const ref = { id: 1, targetEnvironmentId: target };
    for (const mutation of [
      relay.update(ref),
      relay.reorder({ ...ref, status: "todo", orderedIds: [1] }),
      relay.delete(ref),
      relay.linkAdd({ ...ref, targetId: 2, kind: "depends_on" }),
      relay.linkRemove({ ...ref, targetId: 2, kind: "depends_on" }),
    ])
      expect((yield* Effect.flip(mutation)).reason).toBe("unsupported_remote_operation");
    expect(calls).toEqual([]);
  }).pipe(Effect.provide(layer));
});

it.effect("decodes legacy peer taskboard payloads missing linkSummary and links", () => {
  const hostEnv = C.EnvironmentId.make("host");
  const peerEnv = C.EnvironmentId.make("peer");
  const legacyTask = {
    id: 1,
    title: "Legacy remote task",
    description: "",
    status: "todo",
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
    sortOrder: 0,
    createdAt: "",
    updatedAt: "",
    closedAt: null,
    relayCount: 0,
    commitCount: 0,
  };
  const legacyLayer = Layer.mergeAll(
    localLayer,
    Layer.mock(Environment.ServerEnvironment)({ getEnvironmentId: Effect.succeed(hostEnv) }),
    Layer.mock(Orchestrator.OrchestratorV2)({
      getThreadShell: (id) => Effect.succeed(Testkit.liveThreadShell(id)),
    }),
    Layer.mock(Links.PeerLinks)({
      enabled: Effect.succeed(true),
      get: () =>
        Effect.succeedSome({
          environmentId: peerEnv,
          access: "read-only",
        } as C.PeerLink),
    }),
    Layer.mock(Peers.PeerMcpClient)({
      call: (input) => {
        if (input.tool === "taskboard_list") {
          return decodeLegacySnapshot({
            tasks: [legacyTask],
            revision: 1,
            counts: { todo: 1, doing: 0, parked: 0, done: 0, active: 1, all: 1 },
            repos: [],
          }).pipe(Effect.orDie) as Effect.Effect<never>;
        }
        return decodeLegacyDetail({ task: legacyTask, events: [] }).pipe(
          Effect.orDie,
        ) as Effect.Effect<never>;
      },
    }),
  );
  return Effect.gen(function* () {
    const relay = yield* Relay.make(grants);
    const snap = yield* relay.list({ targetEnvironmentId: peerEnv });
    expect(snap.tasks[0]?.linkSummary).toEqual(C.emptyTaskboardLinkSummary());
    const detail = yield* relay.get({ id: 1, targetEnvironmentId: peerEnv });
    expect(detail.task.linkSummary).toEqual(C.emptyTaskboardLinkSummary());
    expect(detail.links).toEqual([]);
  }).pipe(Effect.provide(legacyLayer));
});

it.effect.each([{ unreachable: true }, { missing: true }, { disabled: true }])(
  "reports unavailable peers safely (%j)",
  (options) => {
    const { layer } = run(options);
    return Effect.gen(function* () {
      const relay = yield* Relay.make(grants);
      expect((yield* Effect.flip(relay.list({ targetEnvironmentId: target }))).reason).toBe(
        options.disabled ? "forbidden" : "unreachable",
      );
    }).pipe(Effect.provide(layer));
  },
);
