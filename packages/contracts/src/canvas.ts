import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";

export const CanvasNodeKind = Schema.Literals(["idea", "question", "decision", "note", "group"]);
export type CanvasNodeKind = typeof CanvasNodeKind.Type;
export const CanvasNodeColor = Schema.Literals(["neutral", "blue", "green", "amber", "rose"]);
export type CanvasNodeColor = typeof CanvasNodeColor.Type;
export const CanvasEdgeKind = Schema.Literals(["flow", "branch", "conflict", "ref"]);
export type CanvasEdgeKind = typeof CanvasEdgeKind.Type;
export const CanvasActor = Schema.Literals(["user", "agent"]);
export type CanvasActor = typeof CanvasActor.Type;
export const CanvasId = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
export const CanvasElementId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
);
const finite = Schema.Number.check(Schema.isFinite());
const positive = finite.check(Schema.isGreaterThan(0));
const title = Schema.String.check(Schema.isPattern(/\S/));
export const CanvasViewport = Schema.Struct({ x: finite, y: finite, zoom: positive });
export const Canvas = Schema.Struct({
  id: CanvasId,
  title: Schema.String,
  description: Schema.String,
  viewport: CanvasViewport,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type Canvas = typeof Canvas.Type;
export const CanvasNode = Schema.Struct({
  id: CanvasElementId,
  canvasId: CanvasId,
  kind: CanvasNodeKind,
  title: Schema.String,
  body: Schema.String,
  parentId: Schema.NullOr(CanvasElementId),
  linkedTaskId: Schema.NullOr(CanvasId),
  color: CanvasNodeColor,
  x: finite,
  y: finite,
  width: positive,
  height: positive,
  createdBy: CanvasActor,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type CanvasNode = typeof CanvasNode.Type;
export const CanvasEdge = Schema.Struct({
  id: CanvasElementId,
  canvasId: CanvasId,
  sourceId: CanvasElementId,
  targetId: CanvasElementId,
  label: Schema.String,
  kind: CanvasEdgeKind,
  createdBy: CanvasActor,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type CanvasEdge = typeof CanvasEdge.Type;
export const CanvasSnapshot = Schema.Struct({
  canvases: Schema.Array(Canvas),
  revision: Schema.Number,
});
export type CanvasSnapshot = typeof CanvasSnapshot.Type;
export const CanvasDetail = Schema.Struct({
  canvas: Canvas,
  nodes: Schema.Array(CanvasNode),
  edges: Schema.Array(CanvasEdge),
  revision: Schema.Number,
  markdown: Schema.String,
});
export type CanvasDetail = typeof CanvasDetail.Type;
export const CanvasRef = Schema.Struct({ id: CanvasId });
export type CanvasRef = typeof CanvasRef.Type;
export const CanvasCreateInput = Schema.Struct({
  title,
  description: Schema.optional(Schema.String),
});
export type CanvasCreateInput = typeof CanvasCreateInput.Type;
export const CanvasUpdateInput = Schema.Struct({
  ...CanvasRef.fields,
  title: Schema.optional(title),
  description: Schema.optional(Schema.String),
  viewport: Schema.optional(CanvasViewport),
});
export type CanvasUpdateInput = typeof CanvasUpdateInput.Type;
export const CanvasNodeInput = Schema.Struct({
  id: Schema.optional(CanvasElementId),
  kind: Schema.optional(CanvasNodeKind),
  title: Schema.optional(title),
  body: Schema.optional(Schema.String),
  parentId: Schema.optional(Schema.NullOr(CanvasElementId)),
  linkedTaskId: Schema.optional(Schema.NullOr(CanvasId)),
  color: Schema.optional(CanvasNodeColor),
  x: Schema.optional(finite),
  y: Schema.optional(finite),
  width: Schema.optional(positive),
  height: Schema.optional(positive),
});
export type CanvasNodeInput = typeof CanvasNodeInput.Type;
export const CanvasEdgeInput = Schema.Struct({
  id: Schema.optional(CanvasElementId),
  sourceId: Schema.optional(CanvasElementId),
  targetId: Schema.optional(CanvasElementId),
  label: Schema.optional(Schema.String),
  kind: Schema.optional(CanvasEdgeKind),
});
export type CanvasEdgeInput = typeof CanvasEdgeInput.Type;
const actor = Schema.optional(CanvasActor);
export const CanvasUpsertNodeInput = Schema.Struct({
  canvasId: CanvasId,
  node: CanvasNodeInput,
  actor,
});
export type CanvasUpsertNodeInput = typeof CanvasUpsertNodeInput.Type;
export const CanvasUpsertEdgeInput = Schema.Struct({
  canvasId: CanvasId,
  edge: CanvasEdgeInput,
  actor,
});
export type CanvasUpsertEdgeInput = typeof CanvasUpsertEdgeInput.Type;
export const CanvasMoveNodesInput = Schema.Struct({
  ...CanvasRef.fields,
  moves: Schema.Array(
    Schema.Struct({
      id: CanvasElementId,
      x: finite,
      y: finite,
      width: Schema.optional(positive),
      height: Schema.optional(positive),
      parentId: Schema.optional(Schema.NullOr(CanvasElementId)),
    }),
  ),
});
export type CanvasMoveNodesInput = typeof CanvasMoveNodesInput.Type;
export const CanvasDeleteElementsInput = Schema.Struct({
  ...CanvasRef.fields,
  ids: Schema.Array(CanvasElementId),
});
export type CanvasDeleteElementsInput = typeof CanvasDeleteElementsInput.Type;
export const CanvasLayoutOptions = Schema.Struct({
  direction: Schema.optional(Schema.Literals(["LR", "TB"])),
});
export const CanvasLayoutInput = Schema.Struct({
  ...CanvasRef.fields,
  ...CanvasLayoutOptions.fields,
});
export type CanvasLayoutInput = typeof CanvasLayoutInput.Type;
export const CanvasBatchMutateInput = Schema.Struct({
  ...CanvasRef.fields,
  nodes: Schema.optional(Schema.Array(CanvasNodeInput)),
  edges: Schema.optional(Schema.Array(CanvasEdgeInput)),
  deleteNodeIds: Schema.optional(Schema.Array(CanvasElementId)),
  deleteEdgeIds: Schema.optional(Schema.Array(CanvasElementId)),
  autoLayout: Schema.optional(Schema.Boolean),
  ...CanvasLayoutOptions.fields,
  actor,
});
export type CanvasBatchMutateInput = typeof CanvasBatchMutateInput.Type;
export class CanvasError extends Schema.TaggedError<CanvasError>()("CanvasError", {
  reason: Schema.Literals(["not_found", "invalid_input", "storage"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason === "not_found"
      ? "Canvas or element not found."
      : this.reason === "invalid_input"
        ? "Invalid canvas input or graph relationship."
        : "Canvas storage failed.";
  }
}
export const CANVAS_WS_METHODS = {
  canvasSubscribe: "canvas.subscribe",
  canvasList: "canvas.list",
  canvasGet: "canvas.get",
  canvasCreate: "canvas.create",
  canvasUpdate: "canvas.update",
  canvasDelete: "canvas.delete",
  canvasUpsertNode: "canvas.upsertNode",
  canvasMoveNodes: "canvas.moveNodes",
  canvasDeleteNodes: "canvas.deleteNodes",
  canvasUpsertEdge: "canvas.upsertEdge",
  canvasDeleteEdges: "canvas.deleteEdges",
  canvasLayout: "canvas.layout",
  canvasBatchMutate: "canvas.batchMutate",
} as const;
export const CANVAS_WRITE_RPC_SCOPES = {
  "canvas.create": AuthOrchestrationOperateScope,
  "canvas.update": AuthOrchestrationOperateScope,
  "canvas.delete": AuthOrchestrationOperateScope,
  "canvas.upsertNode": AuthOrchestrationOperateScope,
  "canvas.moveNodes": AuthOrchestrationOperateScope,
  "canvas.deleteNodes": AuthOrchestrationOperateScope,
  "canvas.upsertEdge": AuthOrchestrationOperateScope,
  "canvas.deleteEdges": AuthOrchestrationOperateScope,
  "canvas.layout": AuthOrchestrationOperateScope,
  "canvas.batchMutate": AuthOrchestrationOperateScope,
} as const;
export const CANVAS_READ_RPC_SCOPES = {
  "canvas.subscribe": AuthOrchestrationReadScope,
  "canvas.list": AuthOrchestrationReadScope,
  "canvas.get": AuthOrchestrationReadScope,
} as const;
const error = Schema.Union([CanvasError, EnvironmentAuthorizationError]);
export const canvasRpcs = [
  Rpc.make("canvas.subscribe", {
    payload: Schema.Struct({}),
    success: CanvasSnapshot,
    error,
    stream: true,
  }),
  Rpc.make("canvas.list", { payload: Schema.Struct({}), success: CanvasSnapshot, error }),
  Rpc.make("canvas.get", { payload: CanvasRef, success: CanvasDetail, error }),
  Rpc.make("canvas.create", { payload: CanvasCreateInput, success: CanvasDetail, error }),
  Rpc.make("canvas.update", { payload: CanvasUpdateInput, success: CanvasDetail, error }),
  Rpc.make("canvas.delete", { payload: CanvasRef, success: Schema.Void, error }),
  Rpc.make("canvas.upsertNode", { payload: CanvasUpsertNodeInput, success: CanvasDetail, error }),
  Rpc.make("canvas.moveNodes", { payload: CanvasMoveNodesInput, success: CanvasDetail, error }),
  Rpc.make("canvas.deleteNodes", {
    payload: CanvasDeleteElementsInput,
    success: CanvasDetail,
    error,
  }),
  Rpc.make("canvas.upsertEdge", { payload: CanvasUpsertEdgeInput, success: CanvasDetail, error }),
  Rpc.make("canvas.deleteEdges", {
    payload: CanvasDeleteElementsInput,
    success: CanvasDetail,
    error,
  }),
  Rpc.make("canvas.layout", { payload: CanvasLayoutInput, success: CanvasDetail, error }),
  Rpc.make("canvas.batchMutate", { payload: CanvasBatchMutateInput, success: CanvasDetail, error }),
] as const;
const orderId = (a: { id: string }, b: { id: string }) =>
  a.id.localeCompare(b.id, "en", { numeric: true });
export function renderCanvasMarkdown(
  detail: Pick<CanvasDetail, "canvas" | "nodes" | "edges">,
  options?: { includeGeometry?: boolean },
): string {
  const { canvas, nodes, edges } = detail;
  const line = (text: string) => text.replaceAll(/\s*\n\s*/g, " ");
  const lines = [
    `# ${line(canvas.title)}`,
    `${nodes.length} 个节点 · ${edges.length} 条关系`,
    "",
    canvas.description,
    "",
    "## 节点",
  ];
  const visited = new Set<string>();
  const emit = (node: CanvasNode, depth: number) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const prefix = "  ".repeat(depth);
    lines.push(
      `${prefix}- [${node.id} · ${node.kind}] ${line(node.title)}${node.linkedTaskId === null ? "" : ` · 看板 #${node.linkedTaskId}`}`,
    );
    if (node.body) lines.push(...node.body.split("\n").map((s) => `${prefix}  ${s}`));
    if (options?.includeGeometry)
      lines.push(`${prefix}  geometry: (${node.x}, ${node.y}) ${node.width} × ${node.height}`);
    for (const child of nodes.filter((n) => n.parentId === node.id).sort(orderId))
      emit(child, depth + 1);
  };
  for (const node of nodes.filter((n) => n.parentId === null).sort(orderId)) emit(node, 0);
  for (const node of [...nodes].sort(orderId)) emit(node, 0);
  lines.push("", "## 关系");
  for (const edge of [...edges].sort(orderId))
    lines.push(
      `- ${edge.sourceId} --[${line(edge.label || edge.kind)}]--> ${edge.targetId} (${edge.id} · ${edge.kind})`,
    );
  const incoming = new Map<string, Set<string>>(),
    outgoing = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (!incoming.has(edge.targetId)) incoming.set(edge.targetId, new Set());
    if (!outgoing.has(edge.sourceId)) outgoing.set(edge.sourceId, new Set());
    incoming.get(edge.targetId)!.add(edge.sourceId);
    outgoing.get(edge.sourceId)!.add(edge.targetId);
  }
  const ideas = nodes.filter((n) => n.kind !== "group").sort(orderId);
  const ids = (predicate: (n: CanvasNode) => boolean) =>
    ideas
      .filter(predicate)
      .map((n) => n.id)
      .join(", ") || "无";
  lines.push(
    "",
    "## 拓扑结构",
    `- 起点: ${ids((n) => !incoming.has(n.id) && outgoing.has(n.id))}`,
    `- 终点: ${ids((n) => incoming.has(n.id) && !outgoing.has(n.id))}`,
    `- 分支点: ${ids((n) => (outgoing.get(n.id)?.size ?? 0) > 1)}`,
    `- 独立发散点: ${ids((n) => !incoming.has(n.id) && !outgoing.has(n.id))}`,
  );
  return lines.join("\n").trim();
}
type Geometry = { id: string; x: number; y: number; width: number; height: number };
export function layoutCanvasGraph(
  nodes: ReadonlyArray<CanvasNode>,
  edges: ReadonlyArray<CanvasEdge>,
  options?: { direction?: "LR" | "TB" | undefined },
): ReadonlyArray<Geometry> {
  const sorted = [...nodes].sort(orderId),
    byId = new Map(nodes.map((n) => [n.id, n]));
  const parent = new Map<string, string | null>();
  // Imported parent cycles must terminate even when the server validator is bypassed.
  for (const n of sorted) {
    let p = n.parentId;
    const seen = new Set([n.id]);
    let cyclic = false;
    while (p !== null && byId.has(p)) {
      if (seen.has(p)) {
        cyclic = true;
        break;
      }
      seen.add(p);
      p = byId.get(p)!.parentId;
    }
    parent.set(n.id, !cyclic && byId.get(n.parentId ?? "")?.kind === "group" ? n.parentId : null);
  }
  const result = new Map<string, Geometry>(),
    horizontal = options?.direction !== "TB";
  const pack = (container: string | null): { width: number; height: number } => {
    const children = sorted.filter((n) => parent.get(n.id) === container);
    if (!children.length) return { width: 240, height: 140 };
    for (const n of children) {
      const size = n.kind === "group" ? pack(n.id) : n;
      result.set(n.id, { id: n.id, x: 0, y: 0, width: size.width, height: size.height });
    }
    const childIds = new Set(children.map((n) => n.id));
    const owner = (id: string) => {
      const seen = new Set<string>();
      while (!childIds.has(id) && !seen.has(id)) {
        seen.add(id);
        const p = parent.get(id);
        if (!p) return undefined;
        id = p;
      }
      return childIds.has(id) ? id : undefined;
    };
    const incoming = new Map(children.map((n) => [n.id, new Set<string>()])),
      outgoing = new Map(children.map((n) => [n.id, new Set<string>()]));
    for (const e of edges) {
      const a = owner(e.sourceId),
        b = owner(e.targetId);
      if (a && b && a !== b) {
        outgoing.get(a)!.add(b);
        incoming.get(b)!.add(a);
      }
    }
    const isolated = children.filter((n) => !incoming.get(n.id)!.size && !outgoing.get(n.id)!.size);
    const pending = new Set(children.filter((n) => !isolated.includes(n)).map((n) => n.id)),
      ranks = new Map<string, number>();
    while (pending.size) {
      const id =
        [...pending].find((id) => [...incoming.get(id)!].every((p) => !pending.has(p))) ??
        [...pending][0]!;
      ranks.set(
        id,
        Math.max(0, ...[...incoming.get(id)!].map((p) => (ranks.has(p) ? ranks.get(p)! + 1 : 0))),
      );
      pending.delete(id);
    }
    const shift = (id: string, x: number, y: number) => {
      const box = result.get(id)!;
      box.x += x;
      box.y += y;
      for (const child of sorted.filter((n) => parent.get(n.id) === id)) shift(child.id, x, y);
    };
    let major = 0,
      minorMax = 0;
    for (let rank = 0; rank <= Math.max(-1, ...ranks.values()); rank++) {
      let minor = 0,
        majorSize = 0;
      for (const n of children.filter((n) => ranks.get(n.id) === rank)) {
        const box = result.get(n.id)!;
        shift(n.id, horizontal ? major : minor, horizontal ? minor : major);
        minor += (horizontal ? box.height : box.width) + 48;
        majorSize = Math.max(majorSize, horizontal ? box.width : box.height);
      }
      minorMax = Math.max(minorMax, minor - 48);
      major += majorSize + 80;
    }
    let width = horizontal ? Math.max(0, major - 80) : minorMax,
      height = horizontal ? minorMax : Math.max(0, major - 80);
    const cellWidth = Math.max(0, ...isolated.map((n) => result.get(n.id)!.width)),
      cellHeight = Math.max(0, ...isolated.map((n) => result.get(n.id)!.height));
    const gridY = height > 0 ? height + 80 : 0,
      columns = Math.max(1, Math.ceil(Math.sqrt(isolated.length)));
    isolated.forEach((n, i) =>
      shift(
        n.id,
        (i % columns) * (cellWidth + 48),
        gridY + Math.floor(i / columns) * (cellHeight + 48),
      ),
    );
    if (isolated.length) {
      width = Math.max(width, Math.min(columns, isolated.length) * (cellWidth + 48) - 48);
      height = gridY + Math.ceil(isolated.length / columns) * (cellHeight + 48) - 48;
    }
    if (container !== null) {
      for (const n of children) shift(n.id, 32, 64);
      width += 64;
      height += 96;
    }
    return { width, height };
  };
  pack(null);
  return sorted.map((n) => result.get(n.id)!);
}
