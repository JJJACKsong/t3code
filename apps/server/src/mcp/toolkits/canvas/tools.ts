import * as OrchestratorMcpContract from "@t3tools/contracts/orchestratorMcp";
import * as CanvasContract from "@t3tools/contracts/canvas";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Canvas from "../../../canvas/CanvasService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpContract.OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    Canvas.CanvasService,
    Invocation.McpInvocationContext,
    ThreadManagement.ThreadManagementService,
  ],
};
const { x, y, width, height, ...semanticNode } = CanvasContract.CanvasNode.fields;
const { viewport, ...semanticCanvas } = CanvasContract.Canvas.fields;
const ReadResult = Schema.Struct({
  canvas: Schema.Struct({ ...semanticCanvas, viewport: Schema.optional(viewport) }),
  nodes: Schema.Array(
    Schema.Struct({
      ...semanticNode,
      x: Schema.optional(x),
      y: Schema.optional(y),
      width: Schema.optional(width),
      height: Schema.optional(height),
    }),
  ),
  edges: Schema.Array(CanvasContract.CanvasEdge),
  revision: Schema.Number,
  markdown: Schema.String,
});
export const CanvasToolkit = Toolkit.make(
  Tool.make("canvas_list", {
    ...shared,
    description: "List local thinking canvases with titles and descriptions.",
    parameters: Schema.Struct({ q: Schema.optional(Schema.String) }),
    success: CanvasContract.CanvasSnapshot,
  }),
  Tool.make("canvas_read", {
    ...shared,
    description:
      "Read a semantic graph: grouped ideas, relationships and topology as Markdown, with short IDs for edits. Geometry is omitted unless includeGeometry is true.",
    parameters: Schema.Struct({
      ...CanvasContract.CanvasRef.fields,
      includeGeometry: Schema.optional(Schema.Boolean),
    }),
    success: ReadResult,
  }),
  Tool.make("canvas_create", {
    ...shared,
    description: "Create a thinking canvas. Main sessions only.",
    parameters: CanvasContract.CanvasCreateInput,
    success: CanvasContract.CanvasDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("canvas_mutate", {
    ...shared,
    description:
      "Atomically edit a thinking canvas. Upsert nodes/groups and edges, delete IDs, optionally autoLayout. Use custom short node IDs to reference nodes or groups in this same batch. Existing IDs update; omitted IDs are generated. New nodes require title; new edges require sourceId and targetId. Coordinates are optional and placed automatically. Main sessions only.",
    parameters: Schema.Struct({
      ...CanvasContract.CanvasBatchMutateInput.fields,
      actor: Schema.optional(Schema.Literal("agent")),
    }),
    success: CanvasContract.CanvasDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("canvas_layout", {
    ...shared,
    description:
      "Arrange a canvas into non-overlapping graph layers, fitting groups around children. direction: LR (default) or TB. Main sessions only.",
    parameters: CanvasContract.CanvasLayoutInput,
    success: CanvasContract.CanvasDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("canvas_delete", {
    ...shared,
    description: "Delete a thinking canvas and its nodes and edges. Main sessions only.",
    parameters: CanvasContract.CanvasRef,
    success: Schema.Void,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
);
