import {
  reconcileCanvasEdgeAnchor,
  renderCanvasMarkdown,
  type Canvas,
  type CanvasAnnotationColor,
  type CanvasAnnotationPoint,
  type CanvasDetail,
  type CanvasEdge,
  type CanvasEdgeAnchorField,
  type CanvasEdgeKind,
  type CanvasImageAnnotation,
  type CanvasMoveNodesInput,
  type CanvasNode,
  type CanvasNodeColor,
  type CanvasNodeKind,
  type EnvironmentId,
} from "@t3tools/contracts";
import type { Edge, Node } from "@xyflow/react";

export const GROUP_PADDING_TOP = 64;
export const GROUP_PADDING_X = 32;
export const GROUP_PADDING_BOTTOM = 32;

export const DEFAULT_NODE_WIDTH = 240;
export const DEFAULT_NODE_HEIGHT = 140;
export const DEFAULT_GROUP_WIDTH = 560;
export const DEFAULT_GROUP_HEIGHT = 360;

const DIVERGE_GAP_X = 88;
const COLLISION_GAP = 28;

export interface CanvasTextPointerItem {
  readonly edgeId: string;
  readonly index: number;
  readonly field: CanvasEdgeAnchorField;
  readonly start: number;
  readonly end: number;
  readonly quote: string;
  readonly color: CanvasAnnotationColor;
  readonly targetId: string;
  readonly targetTitle: string;
  readonly targetKind: CanvasNodeKind;
  readonly targetAnnotationId: string | null;
  readonly targetAnnotationIndex: number | null;
}

export interface CanvasPointerDraftSelection {
  readonly sourceNodeId: string;
  readonly field: CanvasEdgeAnchorField;
  readonly start: number;
  readonly end: number;
  readonly quote: string;
}

export interface CanvasFlowNodeHandlers {
  readonly environmentId: EnvironmentId;
  readonly onCommitTitle: (id: string, title: string) => void;
  readonly onCommitContent?: (id: string, title: string, body: string) => void;
  readonly onCancelEdit: () => void;
  readonly onStartEdit: (id: string) => void;
  readonly onOpenLinkedTask: (taskId: number) => void;
  readonly onOpenAnnotator: (nodeId: string, annotationId?: string) => void;
  readonly onStartTextPick?: (nodeId: string) => void;
  readonly onCancelTextPick?: () => void;
  readonly onStartPointerFromSpan?: (
    selection: CanvasPointerDraftSelection,
    pendingContent?: { readonly title: string; readonly body: string },
  ) => void;
  readonly onPickPointerTarget?: (targetNodeId: string, targetAnnotationId?: string | null) => void;
  readonly onHoverPointerEdge?: (edgeId: string | null) => void;
  readonly onFocusPointerTarget?: (
    targetNodeId: string,
    targetAnnotationId?: string | null,
  ) => void;
  readonly onDeletePointerEdge?: (edgeId: string) => void;
}

export type CanvasFlowNodeData = CanvasFlowNodeHandlers & {
  [key: string]: unknown;
  readonly node: CanvasNode;
  readonly isEditing: boolean;
  readonly textPointers?: ReadonlyArray<CanvasTextPointerItem>;
  readonly isPickingText?: boolean;
  readonly isPointingActive?: boolean;
  readonly isPointingSource?: boolean;
  readonly isHighlightedPointerTarget?: boolean;
  readonly highlightedAnnotationId?: string | null;
};

export interface CanvasFlowEdgeHandlers {
  readonly onCommitLabel: (id: string, label: string) => void;
  readonly onCancelEdit: () => void;
  readonly onStartEdit: (id: string) => void;
}

export type CanvasFlowEdgeData = CanvasFlowEdgeHandlers & {
  [key: string]: unknown;
  readonly edge: CanvasEdge;
  readonly isEditing: boolean;
  readonly isPointerHighlighted?: boolean;
  readonly pointerIndex?: number | null;
  readonly targetAnnotationIndex?: number | null;
};

export type CanvasFlowNode = Node<CanvasFlowNodeData, "canvasCard" | "canvasGroup" | "canvasImage">;
export type CanvasFlowEdge = Edge<CanvasFlowEdgeData, "canvasEdge">;

function compareElementIds(a: { readonly id: string }, b: { readonly id: string }): number {
  return a.id.localeCompare(b.id, "en", { numeric: true });
}

function resolveValidParentMap(
  nodes: ReadonlyArray<Pick<CanvasNode, "id" | "kind" | "parentId">>,
): Map<string, string | null> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const resolved = new Map<string, string | null>();
  for (const node of nodes) {
    let current = node.parentId;
    const seen = new Set([node.id]);
    let valid = true;
    while (current !== null) {
      const parent = byId.get(current);
      if (!parent || parent.kind !== "group" || seen.has(current)) {
        valid = false;
        break;
      }
      seen.add(current);
      current = parent.parentId;
    }
    resolved.set(
      node.id,
      valid && node.parentId !== null && byId.get(node.parentId)?.kind === "group"
        ? node.parentId
        : null,
    );
  }
  return resolved;
}

function computeParentDepth(id: string, parentMap: ReadonlyMap<string, string | null>): number {
  let depth = 0;
  let current = parentMap.get(id) ?? null;
  const seen = new Set([id]);
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    depth += 1;
    current = parentMap.get(current) ?? null;
  }
  return depth;
}

export interface CanvasFlowPointerOverlayState {
  readonly edges: ReadonlyArray<CanvasEdge>;
  readonly pickingTextNodeId: string | null;
  readonly pointingSourceNodeId: string | null;
  readonly hoveredPointerEdgeId: string | null;
}

const POINTER_COLOR_CYCLE: ReadonlyArray<CanvasAnnotationColor> = [
  "rose",
  "blue",
  "amber",
  "green",
  "purple",
];

export function pickNextPointerColor(
  existingEdges: ReadonlyArray<Pick<CanvasEdge, "sourceId" | "anchor">>,
  sourceNodeId: string,
): CanvasAnnotationColor {
  const usedCount = existingEdges.filter(
    (edge) => edge.sourceId === sourceNodeId && edge.anchor !== null,
  ).length;
  return POINTER_COLOR_CYCLE[usedCount % POINTER_COLOR_CYCLE.length] ?? "blue";
}

function indexAnchoredEdgesBySource(edges: ReadonlyArray<CanvasEdge>): Map<string, CanvasEdge[]> {
  const bySource = new Map<string, CanvasEdge[]>();
  for (const edge of edges) {
    if (!edge.anchor) continue;
    const bucket = bySource.get(edge.sourceId);
    if (bucket) {
      bucket.push(edge);
    } else {
      bySource.set(edge.sourceId, [edge]);
    }
  }
  return bySource;
}

export function collectNodeTextPointers(
  node: Pick<CanvasNode, "id" | "title" | "body">,
  edges: ReadonlyArray<CanvasEdge>,
  nodesById: ReadonlyMap<string, CanvasNode>,
): CanvasTextPointerItem[] {
  const candidates: Array<{
    readonly edge: CanvasEdge;
    readonly field: CanvasEdgeAnchorField;
    readonly start: number;
    readonly end: number;
    readonly quote: string;
    readonly color: CanvasAnnotationColor;
    readonly targetAnnotationId: string | null;
  }> = [];

  for (const edge of edges) {
    if (edge.sourceId !== node.id || !edge.anchor) continue;
    const text = edge.anchor.field === "title" ? node.title : node.body;
    const reconciled = reconcileCanvasEdgeAnchor(edge.anchor, text);
    if (!reconciled) continue;
    candidates.push({
      edge,
      field: reconciled.field,
      start: reconciled.start,
      end: reconciled.end,
      quote: reconciled.quote,
      color: reconciled.color,
      targetAnnotationId: reconciled.targetAnnotationId,
    });
  }

  candidates.sort((a, b) => {
    if (a.field !== b.field) return a.field === "title" ? -1 : 1;
    if (a.start !== b.start) return a.start - b.start;
    if (a.end !== b.end) return a.end - b.end;
    return compareElementIds(a.edge, b.edge);
  });

  return candidates.map((entry, idx) => {
    const target = nodesById.get(entry.edge.targetId);
    let targetAnnotationIndex: number | null = null;
    if (entry.targetAnnotationId && target?.image) {
      const found = target.image.annotations.findIndex((a) => a.id === entry.targetAnnotationId);
      if (found !== -1) targetAnnotationIndex = found + 1;
    }
    return {
      edgeId: entry.edge.id,
      index: idx + 1,
      field: entry.field,
      start: entry.start,
      end: entry.end,
      quote: entry.quote,
      color: entry.color,
      targetId: entry.edge.targetId,
      targetTitle: target?.title ?? entry.edge.targetId,
      targetKind: target?.kind ?? "idea",
      targetAnnotationId: entry.targetAnnotationId,
      targetAnnotationIndex,
    };
  });
}

export type AnchoredTextSegment =
  | { readonly type: "text"; readonly start: number; readonly text: string }
  | {
      readonly type: "pointer";
      readonly start: number;
      readonly text: string;
      readonly pointer: CanvasTextPointerItem;
    };

export function segmentAnchoredText(
  text: string,
  pointers: ReadonlyArray<CanvasTextPointerItem>,
  field: CanvasEdgeAnchorField,
): AnchoredTextSegment[] {
  const fieldPointers = pointers
    .filter((pointer) => pointer.field === field)
    .toSorted((a, b) => a.start - b.start || a.end - b.end);
  if (fieldPointers.length === 0) {
    return [{ type: "text", start: 0, text }];
  }
  const segments: AnchoredTextSegment[] = [];
  let cursor = 0;
  for (const pointer of fieldPointers) {
    if (pointer.start < cursor || pointer.end > text.length || pointer.end <= pointer.start) {
      continue;
    }
    if (pointer.start > cursor) {
      segments.push({ type: "text", start: cursor, text: text.slice(cursor, pointer.start) });
    }
    segments.push({
      type: "pointer",
      start: pointer.start,
      text: text.slice(pointer.start, pointer.end),
      pointer,
    });
    cursor = pointer.end;
  }
  if (cursor < text.length) {
    segments.push({ type: "text", start: cursor, text: text.slice(cursor) });
  }
  return segments;
}

/**
 * Maps backend absolute-coordinate CanvasNodes into ReactFlow nodes:
 * - Groups are ordered before children (topologically by depth).
 * - Child nodes convert their coordinates relative to their parent group.
 */
export function toFlowNodes(
  canvasNodes: ReadonlyArray<CanvasNode>,
  handlers: CanvasFlowNodeHandlers,
  editingNodeId: string | null,
  selectedNodeIds?: ReadonlySet<string>,
  measuredSizes?: ReadonlyMap<string, { readonly width: number; readonly height: number }>,
  pointerState?: CanvasFlowPointerOverlayState,
): CanvasFlowNode[] {
  const parentMap = resolveValidParentMap(canvasNodes);
  const byId = new Map(canvasNodes.map((node) => [node.id, node]));
  const depthById = new Map<string, number>();
  for (const node of canvasNodes) {
    depthById.set(node.id, computeParentDepth(node.id, parentMap));
  }
  const anchoredBySource = pointerState ? indexAnchoredEdgesBySource(pointerState.edges) : null;
  const hoveredEdge = pointerState?.hoveredPointerEdgeId
    ? (pointerState.edges.find((edge) => edge.id === pointerState.hoveredPointerEdgeId) ?? null)
    : null;
  const ordered = [...canvasNodes].toSorted((a, b) => {
    const depthDiff = (depthById.get(a.id) ?? 0) - (depthById.get(b.id) ?? 0);
    if (depthDiff !== 0) return depthDiff;
    if (a.kind === "group" && b.kind !== "group") return -1;
    if (a.kind !== "group" && b.kind === "group") return 1;
    return compareElementIds(a, b);
  });

  return ordered.map((node) => {
    const parentId = parentMap.get(node.id) ?? null;
    const parent = parentId !== null ? byId.get(parentId) : undefined;
    const depth = depthById.get(node.id) ?? 0;
    const position = parent
      ? { x: node.x - parent.x, y: node.y - parent.y }
      : { x: node.x, y: node.y };
    const measured = measuredSizes?.get(node.id) ?? { width: node.width, height: node.height };
    const sourceAnchoredEdges = anchoredBySource?.get(node.id);
    const textPointers = sourceAnchoredEdges
      ? collectNodeTextPointers(node, sourceAnchoredEdges, byId)
      : undefined;
    const isHighlightedPointerTarget = hoveredEdge?.targetId === node.id;
    const highlightedAnnotationId = isHighlightedPointerTarget
      ? (hoveredEdge?.anchor?.targetAnnotationId ?? null)
      : null;

    return {
      id: node.id,
      type:
        node.kind === "group"
          ? "canvasGroup"
          : node.kind === "image"
            ? "canvasImage"
            : "canvasCard",
      position,
      width: node.width,
      height: node.height,
      // Always provide `measured` so @xyflow/system's `adoptUserNodes` preserves
      // `internals.handleBounds` across controlled re-renders instead of wiping
      // handle coordinates and blocking edge dragging.
      measured: { width: measured.width, height: measured.height },
      style: { width: node.width, height: node.height },
      ...(parentId !== null ? { parentId } : {}),
      ...(selectedNodeIds ? { selected: selectedNodeIds.has(node.id) } : {}),
      zIndex: node.kind === "group" ? depth : 10 + depth,
      data: {
        node,
        isEditing: editingNodeId === node.id,
        ...(textPointers && textPointers.length > 0 ? { textPointers } : {}),
        ...(pointerState
          ? {
              isPickingText: pointerState.pickingTextNodeId === node.id,
              isPointingActive: pointerState.pointingSourceNodeId !== null,
              isPointingSource: pointerState.pointingSourceNodeId === node.id,
              isHighlightedPointerTarget,
              highlightedAnnotationId,
            }
          : {}),
        ...handlers,
      },
    };
  });
}

export function resolveEdgeHandles(
  source: Pick<CanvasNode, "x" | "y" | "width" | "height"> | undefined,
  target: Pick<CanvasNode, "x" | "y" | "width" | "height"> | undefined,
): { readonly sourceHandle: string; readonly targetHandle: string } {
  if (!source || !target) {
    return { sourceHandle: "right", targetHandle: "left" };
  }
  const sourceCenterX = source.x + source.width / 2;
  const sourceCenterY = source.y + source.height / 2;
  const targetCenterX = target.x + target.width / 2;
  const targetCenterY = target.y + target.height / 2;
  const dx = targetCenterX - sourceCenterX;
  const dy = targetCenterY - sourceCenterY;

  if (Math.abs(dx) >= Math.abs(dy) * 0.65) {
    return dx >= 0
      ? { sourceHandle: "right", targetHandle: "left" }
      : { sourceHandle: "left", targetHandle: "right" };
  }
  return dy >= 0
    ? { sourceHandle: "bottom", targetHandle: "top" }
    : { sourceHandle: "top", targetHandle: "bottom" };
}

export function toFlowEdges(
  canvasEdges: ReadonlyArray<CanvasEdge>,
  canvasNodes: ReadonlyArray<CanvasNode>,
  handlers: CanvasFlowEdgeHandlers,
  editingEdgeId: string | null,
  selectedEdgeIds?: ReadonlySet<string>,
  hoveredPointerEdgeId?: string | null,
): CanvasFlowEdge[] {
  const byId = new Map(canvasNodes.map((node) => [node.id, node]));
  const anchoredBySource = indexAnchoredEdgesBySource(canvasEdges);
  const pointerIndexByEdgeId = new Map<string, number>();
  for (const [sourceId, sourceEdges] of anchoredBySource) {
    const sourceNode = byId.get(sourceId);
    if (!sourceNode) continue;
    const pointers = collectNodeTextPointers(sourceNode, sourceEdges, byId);
    for (const pointer of pointers) {
      pointerIndexByEdgeId.set(pointer.edgeId, pointer.index);
    }
  }
  return [...canvasEdges].toSorted(compareElementIds).map((edge) => {
    const targetNode = byId.get(edge.targetId);
    const handles = resolveEdgeHandles(byId.get(edge.sourceId), targetNode);
    let targetAnnotationIndex: number | null = null;
    if (edge.anchor?.targetAnnotationId && targetNode?.image) {
      const idx = targetNode.image.annotations.findIndex(
        (ann) => ann.id === edge.anchor!.targetAnnotationId,
      );
      if (idx !== -1) targetAnnotationIndex = idx + 1;
    }
    const isPointerHighlighted = hoveredPointerEdgeId === edge.id;
    return {
      id: edge.id,
      type: "canvasEdge",
      source: edge.sourceId,
      target: edge.targetId,
      sourceHandle: handles.sourceHandle,
      targetHandle: handles.targetHandle,
      ...(selectedEdgeIds ? { selected: selectedEdgeIds.has(edge.id) } : {}),
      data: {
        edge,
        isEditing: editingEdgeId === edge.id,
        isPointerHighlighted,
        pointerIndex: pointerIndexByEdgeId.get(edge.id) ?? null,
        targetAnnotationIndex,
        ...handlers,
      },
    };
  });
}

export interface FlowPositionEntry {
  readonly id: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly parentId?: string | null | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly measured?: { readonly width?: number | undefined; readonly height?: number | undefined };
}

/**
 * Resolves a ReactFlow node's absolute canvas position by summing ancestor
 * relative positions from the flow node map.
 */
function resolveAbsoluteFlowPosition(
  id: string,
  byId: ReadonlyMap<string, FlowPositionEntry>,
): { readonly x: number; readonly y: number } {
  const seen = new Set<string>();
  let x = 0;
  let y = 0;
  let currentId: string | null | undefined = id;
  while (currentId && !seen.has(currentId)) {
    seen.add(currentId);
    const entry = byId.get(currentId);
    if (!entry) break;
    x += entry.position.x;
    y += entry.position.y;
    currentId = entry.parentId ?? null;
  }
  return { x, y };
}

export function collectDescendantIds(
  rootId: string,
  nodes: ReadonlyArray<{ readonly id: string; readonly parentId?: string | null | undefined }>,
): Set<string> {
  const descendants = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const parentId = queue.shift()!;
    for (const node of nodes) {
      if ((node.parentId ?? null) === parentId && !descendants.has(node.id)) {
        descendants.add(node.id);
        queue.push(node.id);
      }
    }
  }
  return descendants;
}

/**
 * Collects backend moveNodes payloads for dragged/resized flow nodes, including
 * all descendants when a group node is moved so absolute coordinates stay consistent.
 */
export function collectMoveNodesPayload(input: {
  readonly movedFlowNodes: ReadonlyArray<FlowPositionEntry>;
  readonly allFlowNodes: ReadonlyArray<FlowPositionEntry>;
  readonly serverNodes: ReadonlyArray<Pick<CanvasNode, "id" | "width" | "height" | "parentId">>;
  readonly includeSize?: boolean;
}): CanvasMoveNodesInput["moves"] {
  const flowMap = new Map<string, FlowPositionEntry>();
  for (const node of input.allFlowNodes) {
    flowMap.set(node.id, node);
  }
  for (const moved of input.movedFlowNodes) {
    flowMap.set(moved.id, moved);
  }

  const serverById = new Map(input.serverNodes.map((node) => [node.id, node]));
  const mergedList = [...flowMap.values()];
  const targetIds = new Set<string>();

  for (const moved of input.movedFlowNodes) {
    targetIds.add(moved.id);
    for (const childId of collectDescendantIds(moved.id, mergedList)) {
      targetIds.add(childId);
    }
  }

  const moves: Array<CanvasMoveNodesInput["moves"][number]> = [];
  for (const id of targetIds) {
    const entry = flowMap.get(id);
    const serverNode = serverById.get(id);
    if (!entry || !serverNode) continue;
    const abs = resolveAbsoluteFlowPosition(id, flowMap);
    const width = input.includeSize
      ? (entry.measured?.width ?? entry.width ?? serverNode.width)
      : undefined;
    const height = input.includeSize
      ? (entry.measured?.height ?? entry.height ?? serverNode.height)
      : undefined;
    moves.push({
      id,
      x: Math.round(abs.x),
      y: Math.round(abs.y),
      ...(width !== undefined && width > 0 ? { width: Math.round(width) } : {}),
      ...(height !== undefined && height > 0 ? { height: Math.round(height) } : {}),
    });
  }

  return moves.toSorted(compareElementIds);
}

function rectsOverlap(
  a: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  b: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  gap = COLLISION_GAP,
): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  );
}

/**
 * Computes non-overlapping coordinates for Tab (right) or Shift+Tab (left)
 * divergent node creation, keeping the new node in the anchor's group.
 */
export function computeDivergentNodePosition(input: {
  readonly anchor: Pick<CanvasNode, "id" | "x" | "y" | "width" | "height" | "parentId">;
  readonly direction: "left" | "right";
  readonly existingNodes: ReadonlyArray<
    Pick<CanvasNode, "id" | "kind" | "x" | "y" | "width" | "height" | "parentId">
  >;
  readonly width?: number;
  readonly height?: number;
}): { readonly x: number; readonly y: number; readonly parentId: string | null } {
  const width = input.width ?? DEFAULT_NODE_WIDTH;
  const height = input.height ?? DEFAULT_NODE_HEIGHT;
  const x =
    input.direction === "right"
      ? input.anchor.x + input.anchor.width + DIVERGE_GAP_X
      : input.anchor.x - width - DIVERGE_GAP_X;
  let y = input.anchor.y;

  const peers = input.existingNodes.filter(
    (node) => node.id !== input.anchor.id && node.kind !== "group",
  );
  for (let i = 0; i <= peers.length; i += 1) {
    const candidate = { x, y, width, height };
    const hit = peers.find((peer) => rectsOverlap(candidate, peer));
    if (!hit) break;
    y = hit.y + hit.height + COLLISION_GAP;
  }

  return {
    x: Math.round(x),
    y: Math.round(y),
    parentId: input.anchor.parentId,
  };
}

export function nextElementId(prefix: "n" | "g" | "e", existingIds: Iterable<string>): string {
  let maxNumber = 0;
  for (const id of existingIds) {
    if (!id.startsWith(prefix)) continue;
    const suffix = id.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      const value = Number(suffix);
      if (Number.isSafeInteger(value) && value > maxNumber) {
        maxNumber = value;
      }
    }
  }
  return `${prefix}${maxNumber + 1}`;
}

export function buildCanvasThreadTitle(canvas: Pick<Canvas, "title">): string {
  const cleanTitle = canvas.title.trim().replace(/\s+/gu, " ");
  const full = `Canvas: ${cleanTitle || "Untitled"}`;
  return full.length > 80 ? `${full.slice(0, 77)}...` : full;
}

export interface CanvasAgentImageAttachmentMeta {
  readonly nodeId: string;
  readonly title: string;
  readonly fileName: string;
  readonly annotationCount: number;
}

export function buildScopedCanvasDetail(
  detail: CanvasDetail,
  selectedNodeIds: ReadonlySet<string>,
): CanvasDetail {
  if (selectedNodeIds.size === 0) return detail;
  const includedIds = new Set<string>(selectedNodeIds);
  // Include any target node directly referenced by a selected node's text-pointer edge so
  // inline "这个" references always stay grounded.
  for (const edge of detail.edges) {
    if (selectedNodeIds.has(edge.sourceId) && edge.anchor !== null) {
      includedIds.add(edge.targetId);
    }
  }
  const nodes = detail.nodes.filter((node) => includedIds.has(node.id));
  const edges = detail.edges.filter(
    (edge) => includedIds.has(edge.sourceId) && includedIds.has(edge.targetId),
  );
  return {
    ...detail,
    nodes,
    edges,
    markdown: renderCanvasMarkdown({ canvas: detail.canvas, nodes, edges }),
  };
}

export function buildCanvasAgentPrompt(
  detail: Pick<CanvasDetail, "canvas" | "markdown">,
  options?: {
    readonly extraInstruction?: string;
    readonly attachedImages?: ReadonlyArray<CanvasAgentImageAttachmentMeta>;
    readonly scopedSelection?: boolean;
  },
): string {
  const parts: string[] = [];
  const extra = options?.extraInstruction?.trim();
  if (extra) {
    parts.push(extra, "");
  }
  const scopeTag = options?.scopedSelection ? " (selected subset)" : "";
  parts.push(`Thinking Canvas #${detail.canvas.id}: ${detail.canvas.title.trim()}${scopeTag}`, "");
  if (options?.attachedImages && options.attachedImages.length > 0) {
    parts.push("## Attached Canvas Images");
    for (const img of options.attachedImages) {
      const annText =
        img.annotationCount > 0 ? ` (${img.annotationCount} annotations rendered on image)` : "";
      parts.push(`- [${img.nodeId}] ${img.title} → \`${img.fileName}\`${annText}`);
    }
    parts.push("");
  }
  parts.push(
    detail.markdown.trim(),
    "",
    `Please review and act on this thinking canvas (#${detail.canvas.id}). You can call \`canvas_read({ id: ${detail.canvas.id} })\` to inspect the latest graph and \`canvas_mutate({ id: ${detail.canvas.id}, ... })\` or \`canvas_layout({ id: ${detail.canvas.id} })\` to update nodes, edges, or groups directly.`,
  );
  return parts.join("\n");
}

export interface CanvasOutlineItem {
  readonly node: CanvasNode;
  readonly depth: number;
  readonly incomingCount: number;
  readonly outgoingCount: number;
}

export function buildCanvasOutline(
  nodes: ReadonlyArray<CanvasNode>,
  edges: ReadonlyArray<CanvasEdge>,
): ReadonlyArray<CanvasOutlineItem> {
  const parentMap = resolveValidParentMap(nodes);
  const incomingCounts = new Map<string, number>();
  const outgoingCounts = new Map<string, number>();
  for (const edge of edges) {
    outgoingCounts.set(edge.sourceId, (outgoingCounts.get(edge.sourceId) ?? 0) + 1);
    incomingCounts.set(edge.targetId, (incomingCounts.get(edge.targetId) ?? 0) + 1);
  }

  const childrenByParent = new Map<string | null, CanvasNode[]>();
  for (const node of [...nodes].toSorted(compareElementIds)) {
    const parentId = parentMap.get(node.id) ?? null;
    const list = childrenByParent.get(parentId) ?? [];
    list.push(node);
    childrenByParent.set(parentId, list);
  }

  const items: CanvasOutlineItem[] = [];
  const visited = new Set<string>();
  const visit = (parentId: string | null, depth: number) => {
    const children = childrenByParent.get(parentId) ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      items.push({
        node: child,
        depth,
        incomingCount: incomingCounts.get(child.id) ?? 0,
        outgoingCount: outgoingCounts.get(child.id) ?? 0,
      });
      if (child.kind === "group") {
        visit(child.id, depth + 1);
      }
    }
  };

  visit(null, 0);
  return items;
}

export interface CanvasDraftOverrides {
  readonly title?: string;
  readonly body?: string;
  readonly edgeLabel?: string;
  readonly canvasTitle?: string;
  readonly canvasDescription?: string;
}

export function resolveCanvasNodeDraftFields(
  node: Pick<CanvasNode, "title" | "body">,
  overrides: CanvasDraftOverrides,
): { readonly title: string; readonly body: string } {
  return {
    title: overrides.title ?? node.title,
    body: overrides.body ?? node.body,
  };
}

export function resolveCanvasEdgeDraftFields(
  edge: Pick<CanvasEdge, "label">,
  overrides: CanvasDraftOverrides,
): { readonly label: string } {
  return {
    label: overrides.edgeLabel ?? edge.label,
  };
}

export function resolveCanvasMetaDraftFields(
  canvas: Pick<Canvas, "title" | "description">,
  overrides: CanvasDraftOverrides,
): { readonly title: string; readonly description: string } {
  return {
    title: overrides.canvasTitle ?? canvas.title,
    description: overrides.canvasDescription ?? canvas.description,
  };
}

export function updateCanvasDraftOverride<K extends keyof CanvasDraftOverrides>(
  overrides: CanvasDraftOverrides,
  field: K,
  nextValue: string,
  serverValue: string,
  preserveMatchingOverride = false,
): CanvasDraftOverrides {
  if (!preserveMatchingOverride && nextValue === serverValue) {
    if (!(field in overrides)) return overrides;
    const next = { ...overrides };
    delete next[field];
    return next;
  }
  return { ...overrides, [field]: nextValue };
}

export function clearSubmittedCanvasDraftOverrides(
  overrides: CanvasDraftOverrides,
  submitted: Partial<Record<keyof CanvasDraftOverrides, string>>,
): CanvasDraftOverrides {
  let changed = false;
  const next = { ...overrides };
  for (const field of Object.keys(submitted) as Array<keyof CanvasDraftOverrides>) {
    if (field in next && next[field] === submitted[field]) {
      delete next[field];
      changed = true;
    }
  }
  return changed ? next : overrides;
}

export const CANVAS_NODE_KIND_OPTIONS: ReadonlyArray<CanvasNodeKind> = [
  "idea",
  "question",
  "decision",
  "note",
  "group",
];

export const CANVAS_ANNOTATION_COLOR_OPTIONS: ReadonlyArray<CanvasAnnotationColor> = [
  "rose",
  "amber",
  "blue",
  "green",
  "purple",
  "neutral",
];

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, Math.round(value * 10000) / 10000));
}

export function nextAnnotationId(
  existing: ReadonlyArray<Pick<CanvasImageAnnotation, "id">>,
): string {
  let maxNumber = 0;
  for (const item of existing) {
    if (!item.id.startsWith("a")) continue;
    const suffix = item.id.slice(1);
    if (/^\d+$/.test(suffix)) {
      const value = Number(suffix);
      if (Number.isSafeInteger(value) && value > maxNumber) {
        maxNumber = value;
      }
    }
  }
  return `a${maxNumber + 1}`;
}

export function normalizeAnnotationRect(
  start: CanvasAnnotationPoint,
  end: CanvasAnnotationPoint,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const x1 = clampUnit(Math.min(start.x, end.x));
  const y1 = clampUnit(Math.min(start.y, end.y));
  const x2 = clampUnit(Math.max(start.x, end.x));
  const y2 = clampUnit(Math.max(start.y, end.y));
  return {
    x: x1,
    y: y1,
    width: Math.max(0.005, Math.round((x2 - x1) * 10000) / 10000),
    height: Math.max(0.005, Math.round((y2 - y1) * 10000) / 10000),
  };
}

export function simplifyFreehandPoints(
  points: ReadonlyArray<CanvasAnnotationPoint>,
  minDistance = 0.006,
  maxPoints = 180,
): CanvasAnnotationPoint[] {
  if (points.length <= 2) {
    return points.map((p) => ({ x: clampUnit(p.x), y: clampUnit(p.y) }));
  }
  const filtered: CanvasAnnotationPoint[] = [
    { x: clampUnit(points[0]!.x), y: clampUnit(points[0]!.y) },
  ];
  const minDistSq = minDistance * minDistance;
  for (let i = 1; i < points.length - 1; i += 1) {
    const pt = { x: clampUnit(points[i]!.x), y: clampUnit(points[i]!.y) };
    const prev = filtered[filtered.length - 1]!;
    const dx = pt.x - prev.x;
    const dy = pt.y - prev.y;
    if (dx * dx + dy * dy >= minDistSq) {
      filtered.push(pt);
    }
  }
  const last = {
    x: clampUnit(points[points.length - 1]!.x),
    y: clampUnit(points[points.length - 1]!.y),
  };
  const prev = filtered[filtered.length - 1]!;
  if (filtered.length < 2 || last.x !== prev.x || last.y !== prev.y) {
    filtered.push(last);
  }
  if (filtered.length <= maxPoints) {
    return filtered;
  }
  const sampled: CanvasAnnotationPoint[] = [];
  const step = (filtered.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    sampled.push(filtered[Math.min(filtered.length - 1, Math.round(i * step))]!);
  }
  return sampled;
}

export function buildFreehandSvgPath(
  points: ReadonlyArray<CanvasAnnotationPoint>,
  vbWidth: number,
  vbHeight: number,
): string {
  if (points.length === 0) return "";
  const first = points[0]!;
  if (points.length === 1) {
    return `M ${(first.x * vbWidth).toFixed(1)} ${(first.y * vbHeight).toFixed(1)}`;
  }
  const parts: string[] = [
    `M ${(first.x * vbWidth).toFixed(1)} ${(first.y * vbHeight).toFixed(1)}`,
  ];
  for (let i = 1; i < points.length - 1; i += 1) {
    const curr = points[i]!;
    const next = points[i + 1]!;
    const midX = ((curr.x + next.x) / 2) * vbWidth;
    const midY = ((curr.y + next.y) / 2) * vbHeight;
    parts.push(
      `Q ${(curr.x * vbWidth).toFixed(1)} ${(curr.y * vbHeight).toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`,
    );
  }
  const last = points[points.length - 1]!;
  parts.push(`L ${(last.x * vbWidth).toFixed(1)} ${(last.y * vbHeight).toFixed(1)}`);
  return parts.join(" ");
}

export function translateCanvasAnnotation(
  annotation: CanvasImageAnnotation,
  dx: number,
  dy: number,
): CanvasImageAnnotation {
  switch (annotation.kind) {
    case "pin":
    case "text":
      return { ...annotation, x: clampUnit(annotation.x + dx), y: clampUnit(annotation.y + dy) };
    case "rect": {
      const nextX = clampUnit(Math.min(1 - annotation.width, Math.max(0, annotation.x + dx)));
      const nextY = clampUnit(Math.min(1 - annotation.height, Math.max(0, annotation.y + dy)));
      return { ...annotation, x: nextX, y: nextY };
    }
    case "arrow": {
      const minX = Math.min(annotation.x, annotation.x2);
      const maxX = Math.max(annotation.x, annotation.x2);
      const minY = Math.min(annotation.y, annotation.y2);
      const maxY = Math.max(annotation.y, annotation.y2);
      const clampedDx = Math.max(-minX, Math.min(1 - maxX, dx));
      const clampedDy = Math.max(-minY, Math.min(1 - maxY, dy));
      return {
        ...annotation,
        x: clampUnit(annotation.x + clampedDx),
        y: clampUnit(annotation.y + clampedDy),
        x2: clampUnit(annotation.x2 + clampedDx),
        y2: clampUnit(annotation.y2 + clampedDy),
      };
    }
    case "freehand": {
      const xs = annotation.points.map((p) => p.x);
      const ys = annotation.points.map((p) => p.y);
      const clampedDx = Math.max(-Math.min(...xs), Math.min(1 - Math.max(...xs), dx));
      const clampedDy = Math.max(-Math.min(...ys), Math.min(1 - Math.max(...ys), dy));
      return {
        ...annotation,
        points: annotation.points.map((p) => ({
          x: clampUnit(p.x + clampedDx),
          y: clampUnit(p.y + clampedDy),
        })),
      };
    }
  }
}

export function areCanvasAnnotationsEqual(
  a: ReadonlyArray<CanvasImageAnnotation>,
  b: ReadonlyArray<CanvasImageAnnotation>,
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (left === right) continue;
    if (
      left.id !== right.id ||
      left.kind !== right.kind ||
      left.color !== right.color ||
      left.text !== right.text
    ) {
      return false;
    }
    if (left.kind === "pin" && right.kind === "pin") {
      if (left.x !== right.x || left.y !== right.y) return false;
    } else if (left.kind === "text" && right.kind === "text") {
      if (left.x !== right.x || left.y !== right.y) return false;
    } else if (left.kind === "rect" && right.kind === "rect") {
      if (
        left.x !== right.x ||
        left.y !== right.y ||
        left.width !== right.width ||
        left.height !== right.height
      ) {
        return false;
      }
    } else if (left.kind === "arrow" && right.kind === "arrow") {
      if (
        left.x !== right.x ||
        left.y !== right.y ||
        left.x2 !== right.x2 ||
        left.y2 !== right.y2
      ) {
        return false;
      }
    } else if (left.kind === "freehand" && right.kind === "freehand") {
      if (left.points.length !== right.points.length) return false;
      for (let j = 0; j < left.points.length; j += 1) {
        if (left.points[j]!.x !== right.points[j]!.x || left.points[j]!.y !== right.points[j]!.y) {
          return false;
        }
      }
    }
  }
  return true;
}

export function measureAnnotationTextUnits(line: string): number {
  let units = 0;
  for (const ch of line) {
    units += ch.charCodeAt(0) > 255 ? 1.05 : 0.62;
  }
  return units;
}

/**
 * Splits annotation text into display lines while preserving explicit paragraph
 * breaks (`\n`, including blank lines) and soft-wrapping long lines to fit
 * within `maxLineUnits` character-width units.
 */
export function wrapAnnotationTextLines(
  text: string,
  fallbackLabel: string,
  maxLineUnits = 28,
  maxLines = 16,
): string[] {
  const normalized = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  if (!normalized.trim()) {
    return [fallbackLabel];
  }
  const paragraphs = normalized.split("\n");
  const lines: string[] = [];
  const limit = Math.max(4, maxLineUnits);

  for (const paragraph of paragraphs) {
    if (lines.length >= maxLines) break;
    if (paragraph.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    let currentUnits = 0;
    for (const ch of paragraph) {
      const chUnits = ch.charCodeAt(0) > 255 ? 1.05 : 0.62;
      if (current.length > 0 && currentUnits + chUnits > limit) {
        lines.push(current);
        if (lines.length >= maxLines) break;
        current = ch;
        currentUnits = chUnits;
      } else {
        current += ch;
        currentUnits += chUnits;
      }
    }
    if (lines.length < maxLines && current.length > 0) {
      lines.push(current);
    }
  }

  return lines.length > 0 ? lines : [fallbackLabel];
}

export function splitCanvasCardInlineText(
  rawText: string,
): { readonly title: string; readonly body: string } | null {
  const normalized = rawText.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  const firstNonEmptyIndex = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmptyIndex === -1) return null;
  const title = lines[firstNonEmptyIndex]!.trim();
  const rest = lines
    .slice(firstNonEmptyIndex + 1)
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");
  return { title, body: rest };
}

export function computeImageInsertPositions(input: {
  readonly origin: { readonly x: number; readonly y: number };
  readonly sizes: ReadonlyArray<{ readonly width: number; readonly height: number }>;
}): Array<{ readonly x: number; readonly y: number }> {
  const gap = 28;
  const columns =
    input.sizes.length <= 2
      ? input.sizes.length
      : Math.min(3, Math.ceil(Math.sqrt(input.sizes.length)));
  if (input.sizes.length === 1) {
    const first = input.sizes[0]!;
    return [
      {
        x: Math.round(input.origin.x - first.width / 2),
        y: Math.round(input.origin.y - first.height / 2),
      },
    ];
  }
  const cellWidth = Math.max(240, ...input.sizes.map((s) => s.width));
  const cellHeight = Math.max(180, ...input.sizes.map((s) => s.height));
  const startX = input.origin.x - (columns * cellWidth + (columns - 1) * gap) / 2;
  const startY = input.origin.y - cellHeight / 2;
  return input.sizes.map((_size, index) => ({
    x: Math.round(startX + (index % columns) * (cellWidth + gap)),
    y: Math.round(startY + Math.floor(index / columns) * (cellHeight + gap)),
  }));
}

export const CANVAS_NODE_COLOR_OPTIONS: ReadonlyArray<CanvasNodeColor> = [
  "neutral",
  "blue",
  "green",
  "amber",
  "rose",
];

export const CANVAS_EDGE_KIND_OPTIONS: ReadonlyArray<CanvasEdgeKind> = [
  "flow",
  "branch",
  "conflict",
  "ref",
];

export function isSameViewport(
  a: { readonly x: number; readonly y: number; readonly zoom: number },
  b: { readonly x: number; readonly y: number; readonly zoom: number },
): boolean {
  return (
    Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.zoom - b.zoom) < 0.005
  );
}

/**
 * Filters ReactFlow's deletion set down to explicitly selected nodes and edges,
 * preventing group deletion from silently deleting un-selected child nodes.
 */
export function filterExplicitDeleteSelection<
  TNode extends { readonly id: string },
  TEdge extends { readonly id: string; readonly source: string; readonly target: string },
>(input: {
  readonly requestedNodes: ReadonlyArray<TNode>;
  readonly requestedEdges: ReadonlyArray<TEdge>;
  readonly selectedNodeIds: ReadonlySet<string>;
  readonly selectedEdgeIds: ReadonlySet<string>;
}): { readonly nodes: TNode[]; readonly edges: TEdge[] } {
  const nodes = input.requestedNodes.filter((node) => input.selectedNodeIds.has(node.id));
  const deletedNodeIds = new Set(nodes.map((node) => node.id));
  const edges = input.requestedEdges.filter(
    (edge) =>
      input.selectedEdgeIds.has(edge.id) ||
      deletedNodeIds.has(edge.source) ||
      deletedNodeIds.has(edge.target),
  );
  return { nodes, edges };
}

/**
 * Decides whether a draft field commit should submit an RPC or skip and clear the
 * override. When another mutation is already in flight (`isBusy`), reverting to
 * the previous `serverValue` must still submit so it runs after the in-flight write.
 */
export function shouldSubmitCanvasDraftField(input: {
  readonly nextValue: string;
  readonly serverValue: string;
  readonly isBusy: boolean;
  readonly allowEmpty: boolean;
}): "submit" | "skip_and_clear" {
  if (!input.allowEmpty && !input.nextValue) {
    return "skip_and_clear";
  }
  if (!input.isBusy && input.nextValue === input.serverValue) {
    return "skip_and_clear";
  }
  return "submit";
}

export interface TransientPositionEntry {
  readonly x: number;
  readonly y: number;
  readonly token: number;
}

export interface TransientSizeEntry {
  readonly width: number;
  readonly height: number;
  readonly token: number;
}

export interface TransientFlowOverrides {
  readonly nextToken: number;
  readonly positions: ReadonlyMap<string, TransientPositionEntry>;
  readonly sizes: ReadonlyMap<string, TransientSizeEntry>;
}

export const EMPTY_TRANSIENT_OVERRIDES: TransientFlowOverrides = {
  nextToken: 1,
  positions: new Map(),
  sizes: new Map(),
};

export function applyTransientFlowOverrides(
  flowNodes: ReadonlyArray<CanvasFlowNode>,
  transient: TransientFlowOverrides,
): CanvasFlowNode[] {
  if (transient.positions.size === 0 && transient.sizes.size === 0) {
    return flowNodes as CanvasFlowNode[];
  }
  return flowNodes.map((node) => {
    const pos = transient.positions.get(node.id);
    const size = transient.sizes.get(node.id);
    if (!pos && !size) return node;
    return {
      ...node,
      ...(pos ? { position: { x: pos.x, y: pos.y } } : {}),
      ...(size
        ? {
            width: size.width,
            height: size.height,
            measured: { width: size.width, height: size.height },
            style: { width: size.width, height: size.height },
          }
        : {}),
    };
  });
}

export function clearSettledTransientOverrides(
  transient: TransientFlowOverrides,
  settledPositionTokens: ReadonlyMap<string, number>,
  settledSizeTokens: ReadonlyMap<string, number>,
): TransientFlowOverrides {
  if (settledPositionTokens.size === 0 && settledSizeTokens.size === 0) {
    return transient;
  }
  let posChanged = false;
  const nextPositions = new Map(transient.positions);
  for (const [id, token] of settledPositionTokens) {
    const current = nextPositions.get(id);
    if (current && current.token === token) {
      nextPositions.delete(id);
      posChanged = true;
    }
  }
  let sizeChanged = false;
  const nextSizes = new Map(transient.sizes);
  for (const [id, token] of settledSizeTokens) {
    const current = nextSizes.get(id);
    if (current && current.token === token) {
      nextSizes.delete(id);
      sizeChanged = true;
    }
  }
  if (!posChanged && !sizeChanged) return transient;
  return {
    nextToken: transient.nextToken,
    positions: posChanged ? nextPositions : transient.positions,
    sizes: sizeChanged ? nextSizes : transient.sizes,
  };
}

type CanvasGraph = Pick<CanvasDetail, "nodes" | "edges">;

function graphDiff<T extends { readonly id: string }, U>(
  before: readonly T[],
  after: readonly T[],
  project: (item: T) => U,
) {
  const remaining = new Map(before.map((item) => [item.id, item]));
  const changes: U[] = [];
  for (const item of after) {
    const previous = remaining.get(item.id);
    remaining.delete(item.id);
    if (previous === item) continue;
    const next = project(item);
    if (!previous || JSON.stringify(project(previous)) !== JSON.stringify(next)) changes.push(next);
  }
  return { changes, deleted: [...remaining.keys()] };
}

export function buildCanvasRestorePatch(current: CanvasGraph, target: CanvasGraph) {
  // Only compare writable fields. Restoring a snapshot changes server timestamps.
  const nodes = graphDiff(
    current.nodes,
    target.nodes,
    ({ id, kind, title, body, parentId, linkedTaskId, image, color, x, y, width, height }) => ({
      id,
      kind,
      title,
      body,
      parentId,
      linkedTaskId,
      image,
      color,
      x,
      y,
      width,
      height,
    }),
  );
  const edges = graphDiff(
    current.edges,
    target.edges,
    ({ id, sourceId, targetId, label, kind, anchor }) => ({
      id,
      sourceId,
      targetId,
      label,
      kind,
      anchor,
    }),
  );
  return {
    nodes: nodes.changes,
    edges: edges.changes,
    deleteNodeIds: nodes.deleted,
    deleteEdgeIds: edges.deleted,
  };
}
