import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  CanvasDetail,
  CanvasSnapshot,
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
import * as Service from "../../../canvas/CanvasService.ts";
import * as Store from "../../../canvas/CanvasStore.ts";
import { CanvasToolkit } from "./tools.ts";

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
const layer = McpHttpServer.layerCanvasToolkit.pipe(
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
const decodeDetail = Schema.decodeUnknownEffect(CanvasDetail);
const decodeSnapshot = Schema.decodeUnknownEffect(CanvasSnapshot);
it.effect(
  "writes a complete semantic graph in one call and omits geometry on reads unless requested",
  () =>
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer,
        service = yield* Service.CanvasService;
      const create = yield* server.callTool({
        name: "canvas_create",
        arguments: { title: "Plan", description: "Decisions" },
      });
      expect(create.isError).not.toBe(true);
      const {
        canvas: { id },
      } = yield* decodeDetail(create.structuredContent);
      const mutation = yield* server.callTool({
        name: "canvas_mutate",
        arguments: {
          id,
          nodes: [
            { id: "n1", title: "Research", parentId: "g1", body: "Evidence", linkedTaskId: 5 },
            { id: "g1", kind: "group", title: "Scope" },
            { id: "n2", kind: "decision", title: "Ship" },
          ],
          edges: [{ id: "e1", sourceId: "n1", targetId: "n2", label: "therefore" }],
          autoLayout: true,
        },
      });
      expect(mutation.isError).not.toBe(true);
      const detail = yield* decodeDetail(mutation.structuredContent);
      expect(detail.revision).toBe(2);
      expect(detail.nodes.every((n) => n.createdBy === "agent")).toBe(true);
      expect(detail.edges[0]?.createdBy).toBe("agent");
      const read = yield* server.callTool({ name: "canvas_read", arguments: { id } });
      expect(read.isError).not.toBe(true);
      expect(JSON.stringify(read.structuredContent)).toContain("n1 --[therefore]--> n2");
      expect(read.structuredContent).toMatchObject({
        revision: 2,
        nodes: expect.arrayContaining([
          expect.objectContaining({ id: "n1", body: "Evidence", linkedTaskId: 5 }),
        ]),
      });
      expect(JSON.stringify(read.structuredContent)).not.toMatch(
        /"(?:x|y|width|height|viewport)":/,
      );
      const geometric = yield* server.callTool({
        name: "canvas_read",
        arguments: { id, includeGeometry: true },
      });
      expect((yield* decodeDetail(geometric.structuredContent)).markdown).toContain("geometry:");
      expect(
        (yield* server.callTool({ name: "canvas_layout", arguments: { id, direction: "TB" } }))
          .isError,
      ).not.toBe(true);
      expect((yield* service.get({ id })).revision).toBe(3);
      const list = yield* server.callTool({ name: "canvas_list", arguments: {} });
      expect((yield* decodeSnapshot(list.structuredContent)).canvases).toHaveLength(1);
      expect(
        (yield* server.callTool({ name: "canvas_delete", arguments: { id } })).isError,
      ).not.toBe(true);
      expect((yield* service.list()).canvases).toEqual([]);
    }).pipe(
      Effect.provide(layer),
      Effect.provideService(Invocation.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    ),
);
it.effect(
  "hides all writes from subagents and rejects calls bypassing discovery while permitting semantic reads",
  () =>
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer,
        service = yield* Service.CanvasService;
      const {
        canvas: { id },
      } = yield* service.create({ title: "Protected" });
      const built = yield* CanvasToolkit,
        tools = CanvasToolkit.tools;
      for (const [name, tool] of Object.entries(tools)) {
        const enabled = Context.getOrUndefined(tool.annotations, McpSchema.EnabledWhen);
        if (name === "canvas_list" || name === "canvas_read") {
          expect(enabled).toBeUndefined();
          expect(
            (yield* server.callTool({ name, arguments: name === "canvas_read" ? { id } : {} }))
              .isError,
          ).not.toBe(true);
        } else {
          expect(enabled?.({ protocolVersion: "", capabilities: {} })).toBe(false);
          const results = yield* built
            .handle(name as keyof typeof tools, {
              id,
              title: "Forbidden",
              nodes: [{ title: "Forbidden" }],
            })
            .pipe(Stream.unwrap, Stream.runCollect);
          expect(JSON.stringify(results)).toContain("Subagents cannot write canvases");
        }
      }
      expect((yield* service.list()).revision).toBe(1);
    }).pipe(
      Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layer))),
      Effect.provideService(Invocation.McpInvocationContext, {
        ...scope,
        thread: { ...scope.thread!, subagent: true },
      }),
      Effect.provideService(McpSchema.McpServerClient, client),
    ),
);
it.effect("maps invalid batch errors and prevents writes by read-only MCP clients", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer,
      service = yield* Service.CanvasService;
    const {
      canvas: { id },
    } = yield* service.create({ title: "Safe" });
    const bad = yield* server.callTool({
      name: "canvas_mutate",
      arguments: {
        id,
        nodes: [{ title: "Rollback" }],
        edges: [{ sourceId: "n1", targetId: "missing" }],
      },
    });
    expect(bad.isError).toBe(true);
    expect((yield* service.list()).revision).toBe(1);
    for (const [name, args] of [
      ["canvas_create", { title: "Denied" }],
      ["canvas_mutate", { id, nodes: [{ title: "Denied" }] }],
      ["canvas_layout", { id }],
      ["canvas_delete", { id }],
    ] as const) {
      const result = yield* server.callTool({ name, arguments: args }).pipe(
        Effect.provideService(Invocation.McpInvocationContext, {
          ...scope,
          thread: undefined,
          client: { sessionId: "external", label: "test", access: "read-only" },
        }),
      );
      expect(result.isError).toBe(true);
    }
    expect((yield* service.list()).revision).toBe(1);
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(Invocation.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, client),
  ),
);
