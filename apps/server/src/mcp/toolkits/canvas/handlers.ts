import * as CanvasContract from "@t3tools/contracts/canvas";
import * as OrchestratorMcpContract from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Canvas from "../../../canvas/CanvasService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { CanvasToolkit } from "./tools.ts";

const isCanvasError = Schema.is(CanvasContract.CanvasError);
const mapError = (error: CanvasContract.CanvasError) =>
  new OrchestratorMcpContract.OrchestratorMcpFailure({
    code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });
const writable = Effect.fn("CanvasMcp.writable")(function* () {
  const scope = yield* Invocation.McpInvocationContext;
  if (scope.thread?.subagent === true)
    return yield* new OrchestratorMcpContract.OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Subagents cannot write canvases; the main session owns the thinking graph.",
    });
  return yield* Canvas.CanvasService;
});
export const layer = Access.toLayer(CanvasToolkit, {
  canvas_list: Access.reads((input) =>
    Canvas.CanvasService.pipe(
      Effect.flatMap((s) => s.list()),
      Effect.map((snapshot) => ({
        ...snapshot,
        canvases: snapshot.canvases.filter(
          (c) =>
            !input.q ||
            `${c.title}\n${c.description}`.toLowerCase().includes(input.q.toLowerCase()),
        ),
      })),
      Effect.mapError(mapError),
    ),
  ),
  canvas_read: Access.reads((input) =>
    Canvas.CanvasService.pipe(
      Effect.flatMap((s) => s.get(input)),
      Effect.map((detail) => {
        if (input.includeGeometry)
          return {
            ...detail,
            markdown: CanvasContract.renderCanvasMarkdown(detail, { includeGeometry: true }),
          };
        const { viewport: _viewport, ...canvas } = detail.canvas;
        return {
          ...detail,
          canvas,
          nodes: detail.nodes.map(
            ({ x: _x, y: _y, width: _width, height: _height, ...node }) => node,
          ),
        };
      }),
      Effect.mapError(mapError),
    ),
  ),
  canvas_create: Access.writes((input) =>
    writable().pipe(
      Effect.flatMap((s) => s.create(input)),
      Effect.mapError((e) => (isCanvasError(e) ? mapError(e) : e)),
    ),
  ),
  canvas_mutate: Access.writes((input) =>
    writable().pipe(
      Effect.flatMap((s) => s.batchMutate({ ...input, actor: "agent" })),
      Effect.mapError((e) => (isCanvasError(e) ? mapError(e) : e)),
    ),
  ),
  canvas_layout: Access.writes((input) =>
    writable().pipe(
      Effect.flatMap((s) => s.layout(input)),
      Effect.mapError((e) => (isCanvasError(e) ? mapError(e) : e)),
    ),
  ),
  canvas_delete: Access.writes((input) =>
    writable().pipe(
      Effect.flatMap((s) => s.delete(input)),
      Effect.mapError((e) => (isCanvasError(e) ? mapError(e) : e)),
    ),
  ),
});
