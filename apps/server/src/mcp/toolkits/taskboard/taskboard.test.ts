import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  TaskboardDetail,
  TaskboardSnapshot,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Access from "../../McpToolAccess.ts";
import * as Handlers from "./handlers.ts";
import { McpSchema, McpServer } from "effect/ai";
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
const layer = McpHttpServer.layerTaskboardToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(Service.layer.pipe(Layer.provide(Store.layerFromPath(":memory:")))),
  Layer.provideMerge(
    Layer.mock(Orchestrator.OrchestratorV2)({
      getThreadShell: (id) =>
        Effect.succeed({ ...Testkit.liveThreadShell(id), title: "Automatic title" }),
    }),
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
