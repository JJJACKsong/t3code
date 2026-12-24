import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskboardDetail, TaskboardSnapshot } from "@t3tools/contracts/taskboard";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as PeerMcpClient from "../../../peer/PeerMcpClient.ts";
import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Access from "../../McpToolAccess.ts";
import * as Handlers from "./handlers.ts";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Testkit from "../../McpToolAccess.testkit.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as Service from "../../../taskboard/TaskboardService.ts";
import * as Store from "../../../taskboard/TaskboardStore.ts";
import { TaskboardToolkit } from "./tools.ts";

const threadId = ThreadId.make("main-session");
const scope: Invocation.McpInvocationScope = {
  environmentId: EnvironmentId.make("env"),
  requestNamespace: "test",
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
  client: undefined,
  thread: {
    threadId,
    providerSessionId: "session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
  getClient: Effect.die("unused"),
});
const base = McpToolkitSupport.makeMcpTestBaseLayer({ name: "taskboard-toolkit" });
const threadShellLayer = (getThreadShell: Orchestrator.OrchestratorV2Shape["getThreadShell"]) =>
  Layer.effect(
    Orchestrator.OrchestratorV2,
    Effect.map(Orchestrator.OrchestratorV2, (engine) =>
      Orchestrator.OrchestratorV2.of({ ...engine, getThreadShell }),
    ),
  ).pipe(Layer.provide(base));

const layer = McpHttpServer.layerTaskboardToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(Service.layer.pipe(Layer.provide(Store.layerFromPath(":memory:")))),
  Layer.provideMerge(
    threadShellLayer((id) =>
      Effect.succeed({ ...Testkit.liveThreadShell(id), title: "Automatic title" }),
    ),
  ),
  Layer.provideMerge(Testkit.liveThreadsLayer),
);
const decodeDetail = Schema.decodeUnknownEffect(TaskboardDetail);
const decodeSnapshot = Schema.decodeUnknownEffect(TaskboardSnapshot);
it.effect(
  "automatically records caller identity and exposes MCP writes through the same live service",
  () =>
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const service = yield* Service.TaskboardService;
      const create = yield* server.callTool({
        name: "taskboard_create",
        arguments: { title: "@repo work" },
      });
      expect(create.isError).not.toBe(true);
      const created = yield* decodeDetail(create.structuredContent);
      expect(created.events[0]).toMatchObject({
        actor: "agent",
        threadId,
        threadTitle: "Automatic title",
        envId: "env",
      });
      const id = created.task.id;
      const claimed = yield* server.callTool({ name: "taskboard_claim", arguments: { id } });
      expect((yield* decodeDetail(claimed.structuredContent)).task).toMatchObject({
        currentThreadId: threadId,
        currentThreadTitle: "Automatic title",
        relayCount: 1,
      });
      for (const [name, args] of [
        ["taskboard_commit", { id, message: "step", commitSha: "abc" }],
        ["taskboard_note", { id, message: "note" }],
        ["taskboard_park", { id, reason: "wait" }],
        ["taskboard_close", { id, summary: "shipped" }],
        ["taskboard_reopen", { id }],
      ] as const)
        expect((yield* server.callTool({ name, arguments: args })).isError).not.toBe(true);
      const latest = yield* service.subscribe().pipe(Stream.take(1), Stream.runCollect);
      expect(latest[0]?.revision).toBe(7);
      expect(latest[0]?.tasks[0]).toMatchObject({ status: "todo", commitCount: 1 });
      expect(
        (yield* server.callTool({ name: "taskboard_show", arguments: { id } })).isError,
      ).not.toBe(true);
      const listed = yield* server.callTool({ name: "taskboard_list", arguments: {} });
      expect((yield* decodeSnapshot(listed.structuredContent)).tasks).toHaveLength(1);
    }).pipe(
      Effect.provide(layer),
      Effect.provideService(Invocation.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    ),
);

it.effect(
  "hides every write from subagents and rejects direct handler invocation after discovery is bypassed",
  () =>
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const service = yield* Service.TaskboardService;
      const {
        task: { id },
      } = yield* service.create({ title: "protected" });
      const built = yield* TaskboardToolkit;
      const tools = TaskboardToolkit.tools;
      for (const [name, tool] of Object.entries(tools)) {
        const enabled = Context.getOrUndefined(tool.annotations, McpSchema.EnabledWhen);
        if (name === "taskboard_list" || name === "taskboard_show") {
          expect(enabled).toBeUndefined();
          expect(
            (yield* server.callTool({ name, arguments: name === "taskboard_show" ? { id } : {} }))
              .isError,
          ).not.toBe(true);
        } else {
          expect(enabled?.({ protocolVersion: "", capabilities: {} })).toBe(false);
          const results = yield* built
            .handle(name as keyof typeof tools, {
              id,
              targetId: id + 1,
              kind: "depends_on",
              title: "forbidden",
              message: "forbidden",
              summary: "forbidden",
            })
            .pipe(Stream.unwrap, Stream.runCollect);
          expect(JSON.stringify(results)).toContain("Subagents cannot write taskboard");
        }
      }
      expect((yield* service.list({ status: "all" })).revision).toBe(1);
    }).pipe(
      Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layer))),
      Effect.provideService(Invocation.McpInvocationContext, {
        ...scope,
        thread: { ...scope.thread!, subagent: true },
      }),
      Effect.provideService(McpSchema.McpServerClient, client),
    ),
);

it.effect("refuses claim without a calling thread", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const result = yield* server.callTool({ name: "taskboard_claim", arguments: { id: 1 } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("requires a calling thread context");
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(Invocation.McpInvocationContext, {
      ...scope,
      thread: undefined,
      client: { sessionId: "external", label: "test", access: "full-access" },
    }),
    Effect.provideService(McpSchema.McpServerClient, client),
  ),
);

it.effect("records authenticated linked sender identity and ignores unlinked sender claims", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const sender = {
      environmentId: EnvironmentId.make("source-env"),
      threadId: ThreadId.make("source-thread"),
      title: "Source title",
    };
    const clientScope = {
      ...scope,
      thread: undefined,
      client: {
        sessionId: "link",
        label: "peer",
        access: "full-access" as const,
        linked: true,
        senderThread: sender,
      },
    };
    const created = yield* server
      .callTool({ name: "taskboard_create", arguments: { title: "linked" } })
      .pipe(Effect.provideService(Invocation.McpInvocationContext, clientScope));
    const detail = yield* decodeDetail(created.structuredContent);
    expect(detail.events[0]).toMatchObject({
      actor: "agent",
      envId: sender.environmentId,
      threadId: sender.threadId,
      threadTitle: sender.title,
    });
    const claimed = yield* server
      .callTool({ name: "taskboard_claim", arguments: { id: detail.task.id } })
      .pipe(Effect.provideService(Invocation.McpInvocationContext, clientScope));
    expect((yield* decodeDetail(claimed.structuredContent)).task).toMatchObject({
      currentThreadId: sender.threadId,
    });
    const unlinked = yield* server
      .callTool({ name: "taskboard_claim", arguments: { id: detail.task.id } })
      .pipe(
        Effect.provideService(Invocation.McpInvocationContext, {
          ...clientScope,
          client: { ...clientScope.client, linked: false },
        }),
      );
    expect(unlinked.isError).toBe(true);
    const readOnly = yield* server
      .callTool({ name: "taskboard_note", arguments: { id: detail.task.id, message: "no" } })
      .pipe(
        Effect.provideService(Invocation.McpInvocationContext, {
          ...clientScope,
          client: { ...clientScope.client, access: "read-only" },
        }),
      );
    expect(readOnly.isError).toBe(true);
    expect(JSON.stringify(readOnly.content)).toContain("read-only");
    const local = yield* server
      .callTool({
        name: "taskboard_note",
        arguments: { id: detail.task.id, message: "local wins" },
      })
      .pipe(
        Effect.provideService(Invocation.McpInvocationContext, {
          ...clientScope,
          thread: scope.thread,
        }),
      );
    expect((yield* decodeDetail(local.structuredContent)).events.at(-1)).toMatchObject({
      threadId,
      envId: scope.environmentId,
      threadTitle: "Automatic title",
    });
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(Invocation.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, client),
  ),
);

it.effect(
  "routes environmentId through PeerForwarding with caller limits and blocks subagents before forwarding",
  () => {
    const calls: Array<{
      tool: string;
      environmentId: EnvironmentId;
      sender?: unknown;
      arguments: Record<string, unknown>;
      limits: PeerMcpClient.PeerCallLimits;
    }> = [];
    let remoteDetail: TaskboardDetail | undefined;
    const forwarding = PeerForwarding.layer.pipe(
      Layer.provide(
        Layer.succeed(PeerMcpClient.PeerMcpClient, {
          call: (input) =>
            Effect.gen(function* () {
              calls.push(input);
              // oxlint-disable-next-line t3code/no-inline-schema-compile -- The peer supplies a different decoder for each tool.
              return yield* Schema.decodeEffect(input.success)(
                input.tool === "taskboard_list"
                  ? {
                      revision: 42,
                      tasks: [],
                      repos: [],
                      counts: { todo: 0, doing: 0, parked: 0, done: 0, active: 0, all: 0 },
                    }
                  : remoteDetail,
              ).pipe(Effect.orDie);
            }),
        }),
      ),
      Layer.provide(Testkit.liveThreadsLayer),
      Layer.provide(NodeCrypto.layer),
      Layer.provide(base),
    );
    return Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const environmentId = EnvironmentId.make("remote-env");
      const result = yield* server.callTool({
        name: "taskboard_list",
        arguments: { environmentId, status: "all" },
      });
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      expect((yield* decodeSnapshot(result.structuredContent)).revision).toBe(42);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        tool: "taskboard_list",
        environmentId,
        sender: { environmentId: scope.environmentId, threadId },
        arguments: { status: "all" },
        limits: { interactionMode: "default" },
      });
      expect(calls[0]?.arguments).not.toHaveProperty("environmentId");
      const service = yield* Service.TaskboardService;
      remoteDetail = yield* service.create({ title: "routing fixture" });
      const id = remoteDetail.task.id;
      for (const [name, arguments_] of [
        ["taskboard_show", { id }],
        ["taskboard_create", { title: "remote" }],
        ["taskboard_claim", { id }],
        ["taskboard_commit", { id, message: "step" }],
        ["taskboard_note", { id, message: "note" }],
        ["taskboard_park", { id }],
        ["taskboard_close", { id, summary: "done" }],
        ["taskboard_reopen", { id }],
      ] as const) {
        const forwarded = yield* server.callTool({
          name,
          arguments: { ...arguments_, environmentId },
        });
        expect((yield* decodeDetail(forwarded.structuredContent)).task.id).toBe(id);
      }
      expect(calls).toHaveLength(9);
      for (const call of calls) expect(call.arguments).not.toHaveProperty("environmentId");
      // Supplying this environment is still a local call.
      yield* server.callTool({
        name: "taskboard_list",
        arguments: { environmentId: scope.environmentId },
      });
      const refused = yield* server
        .callTool({ name: "taskboard_note", arguments: { environmentId, id, message: "no" } })
        .pipe(
          Effect.provideService(Invocation.McpInvocationContext, {
            ...scope,
            thread: undefined,
            client: { sessionId: "read-only", label: "test", access: "read-only" },
          }),
        );
      expect(refused.isError).toBe(true);
      const toolkit = yield* TaskboardToolkit;
      for (const name of [
        "taskboard_create",
        "taskboard_claim",
        "taskboard_commit",
        "taskboard_note",
        "taskboard_park",
        "taskboard_close",
        "taskboard_reopen",
        "taskboard_link_add",
        "taskboard_link_remove",
      ] as const) {
        const blocked = yield* toolkit
          .handle(name, {
            environmentId,
            id: 1,
            targetId: 2,
            kind: "depends_on",
            title: "no",
            message: "no",
            summary: "no",
          })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.provideService(Invocation.McpInvocationContext, {
              ...scope,
              thread: { ...scope.thread!, subagent: true },
            }),
          );
        expect(JSON.stringify(blocked)).toContain("Subagents cannot");
      }
      expect(calls).toHaveLength(9);
      expect((yield* service.list({ status: "all" })).revision).toBe(1);
    }).pipe(
      Effect.provide(
        Access.HandlersLayer.layer(Handlers.layer).pipe(
          Layer.provideMerge(layer),
          Layer.provide(forwarding),
        ),
      ),
      Effect.provideService(Invocation.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    );
  },
);

it.effect(
  "supports taskboard_link_add/remove, exposes links in show/list, and enforces delegated + fail-closed single-writer guards",
  () =>
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const first = yield* decodeDetail(
        (yield* server.callTool({ name: "taskboard_create", arguments: { title: "First" } }))
          .structuredContent,
      );
      const second = yield* decodeDetail(
        (yield* server.callTool({ name: "taskboard_create", arguments: { title: "Second" } }))
          .structuredContent,
      );

      const linked = yield* server.callTool({
        name: "taskboard_link_add",
        arguments: { id: first.task.id, targetId: second.task.id, kind: "depends_on" },
      });
      expect(linked.isError).not.toBe(true);
      const linkedDetail = yield* decodeDetail(linked.structuredContent);
      expect(linkedDetail.links).toHaveLength(1);
      expect(linkedDetail.task.linkSummary.unresolvedBlockerIds).toEqual([second.task.id]);

      const shown = yield* decodeDetail(
        (yield* server.callTool({ name: "taskboard_show", arguments: { id: first.task.id } }))
          .structuredContent,
      );
      expect(shown.links[0]).toMatchObject({ taskId: second.task.id, kind: "depends_on" });
      const listed = yield* decodeSnapshot(
        (yield* server.callTool({ name: "taskboard_list", arguments: {} })).structuredContent,
      );
      expect(listed.tasks.find((t) => t.id === first.task.id)?.linkSummary.blockedByCount).toBe(1);

      const unlinked = yield* server.callTool({
        name: "taskboard_link_remove",
        arguments: { id: first.task.id, targetId: second.task.id, kind: "depends_on" },
      });
      expect((yield* decodeDetail(unlinked.structuredContent)).links).toEqual([]);

      // Owner external OAuth client (non-linked) can create/link, while missing thread+client fails closed
      const externalCreate = yield* server
        .callTool({ name: "taskboard_create", arguments: { title: "owner-cli" } })
        .pipe(
          Effect.provideService(Invocation.McpInvocationContext, {
            ...scope,
            thread: undefined,
            client: { sessionId: "owner-cli", label: "CLI", access: "full-access" },
          }),
        );
      expect(externalCreate.isError).not.toBe(true);

      const anonymousFail = yield* server
        .callTool({ name: "taskboard_note", arguments: { id: first.task.id, message: "anon" } })
        .pipe(
          Effect.provideService(Invocation.McpInvocationContext, {
            ...scope,
            thread: undefined,
            client: undefined,
          }),
        );
      expect(anonymousFail.isError).toBe(true);

      // Local subagent without scope.thread.subagent flag and remote delegatedFrom thread are both blocked
      const delegatedThreadsLayer = McpHttpServer.layerTaskboardToolkit.pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provideMerge(Service.layer.pipe(Layer.provide(Store.layerFromPath(":memory:")))),
        Layer.provideMerge(
          threadShellLayer((id) => {
            if (id === "missing-thread") return Effect.succeed(null);
            if (id === "local-subagent") {
              return Effect.succeed({
                ...Testkit.liveThreadShell(id),
                lineage: {
                  rootThreadId: threadId,
                  parentThreadId: threadId,
                  relationshipToParent: "subagent",
                },
              });
            }
            return Effect.succeed({
              ...Testkit.liveThreadShell(id),
              delegatedFrom: {
                environmentId: EnvironmentId.make("parent-env"),
                threadId: ThreadId.make("parent-thread"),
                title: "Parent",
              },
            });
          }),
        ),
        Layer.provideMerge(Testkit.liveThreadsLayer),
      );
      for (const badId of ["missing-thread", "local-subagent", "remote-delegated"]) {
        const result = yield* Effect.gen(function* () {
          const mcp = yield* McpServer.McpServer;
          return yield* mcp.callTool({
            name: "taskboard_create",
            arguments: { title: "should-fail" },
          });
        }).pipe(
          Effect.provide(delegatedThreadsLayer),
          Effect.provideService(Invocation.McpInvocationContext, {
            ...scope,
            thread: {
              ...scope.thread!,
              threadId: ThreadId.make(badId),
              subagent: false,
            },
          }),
          Effect.provideService(McpSchema.McpServerClient, client),
        );
        expect(result.isError).toBe(true);
      }
    }).pipe(
      Effect.provide(layer),
      Effect.provideService(Invocation.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    ),
);
