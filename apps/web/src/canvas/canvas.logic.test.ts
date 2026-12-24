import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CanvasDetail, CanvasEdge, CanvasNode } from "@t3tools/contracts/canvas";
import { describe, expect, it } from "vite-plus/test";
import {
  EMPTY_TRANSIENT_OVERRIDES,
  applyTransientFlowOverrides,
  areCanvasAnnotationsEqual,
  buildCanvasAgentPrompt,
  buildCanvasOutline,
  buildCanvasThreadTitle,
  buildFreehandSvgPath,
  buildScopedCanvasDetail,
  clearSettledTransientOverrides,
  clearSubmittedCanvasDraftOverrides,
  collectMoveNodesPayload,
  collectNodeTextPointers,
  computeDivergentNodePosition,
  computeImageInsertPositions,
  nextAnnotationId,
  nextElementId,
  normalizeAnnotationRect,
  pickNextPointerColor,
  resolveCanvasNodeDraftFields,
  resolveEdgeHandles,
  segmentAnchoredText,
  shouldSubmitCanvasDraftField,
  simplifyFreehandPoints,
  splitCanvasCardInlineText,
  toFlowNodes,
  translateCanvasAnnotation,
  updateCanvasDraftOverride,
  wrapAnnotationTextLines,
  type TransientFlowOverrides,
} from "./canvas.logic";
import {
  planCanvasUndo,
  recordCanvasEdit,
  type CanvasGraph,
  type CanvasPatch,
} from "./canvasHistory.logic";
import { deriveCanvasImageTitle, isCanvasImageFile } from "./canvasImageUpload";

function makeNode(overrides: Partial<CanvasNode> = {}): CanvasNode {
  return {
    id: "n1",
    canvasId: 1,
    kind: "idea",
    title: "Explore offline sync",
    body: "",
    parentId: null,
    linkedTaskId: null,
    image: null,
    color: "neutral",
    x: 100,
    y: 120,
    width: 240,
    height: 140,
    createdBy: "user",
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

function makeEdge(overrides: Partial<CanvasEdge> = {}): CanvasEdge {
  return {
    id: "e1",
    canvasId: 1,
    sourceId: "n1",
    targetId: "n2",
    label: "leads to",
    kind: "flow",
    anchor: null,
    createdBy: "user",
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

const noopHandlers = {
  environmentId: EnvironmentId.make("env-local"),
  onCommitTitle: () => {},
  onCancelEdit: () => {},
  onStartEdit: () => {},
  onOpenLinkedTask: () => {},
  onOpenAnnotator: () => {},
};

describe("canvas coordinate mapping & group drag moves", () => {
  it("orders groups before children and converts child positions to relative coordinates", () => {
    const child = makeNode({ id: "n1", parentId: "g1", x: 132, y: 164 });
    const group = makeNode({
      id: "g1",
      kind: "group",
      title: "Architecture",
      x: 100,
      y: 100,
      width: 560,
      height: 360,
    });
    const standalone = makeNode({ id: "n2", x: 700, y: 100 });

    // Even when child appears before group in server list, flow nodes place group first.
    const flowNodes = toFlowNodes([child, standalone, group], noopHandlers, null);
    expect(flowNodes.map((n) => n.id)).toEqual(["g1", "n2", "n1"]);

    const flowGroup = flowNodes.find((n) => n.id === "g1")!;
    const flowChild = flowNodes.find((n) => n.id === "n1")!;
    expect(flowGroup.position).toEqual({ x: 100, y: 100 });
    expect(flowChild.parentId).toBe("g1");
    expect(flowChild.position).toEqual({ x: 32, y: 64 });
  });

  it("collects group and all recursive descendant moves in absolute coordinates on group drag", () => {
    const g1 = makeNode({ id: "g1", kind: "group", x: 100, y: 100, width: 600, height: 420 });
    const g2 = makeNode({
      id: "g2",
      kind: "group",
      parentId: "g1",
      x: 132,
      y: 164,
      width: 320,
      height: 220,
    });
    const n1 = makeNode({ id: "n1", parentId: "g2", x: 164, y: 228 });
    const n2 = makeNode({ id: "n2", x: 800, y: 100 });

    const initialFlow = toFlowNodes([g1, g2, n1, n2], noopHandlers, null);
    // Simulate user dragging g1 from (100, 100) to (250, 180)
    const movedG1 = {
      ...initialFlow.find((n) => n.id === "g1")!,
      position: { x: 250, y: 180 },
    };

    const moves = collectMoveNodesPayload({
      movedFlowNodes: [movedG1],
      allFlowNodes: initialFlow,
      serverNodes: [g1, g2, n1, n2],
    });

    expect(moves).toEqual([
      { id: "g1", x: 250, y: 180 },
      { id: "g2", x: 282, y: 244 },
      { id: "n1", x: 314, y: 308 },
    ]);
  });

  it("converts child drag back to absolute coordinates without moving parent", () => {
    const g1 = makeNode({ id: "g1", kind: "group", x: 100, y: 100, width: 560, height: 360 });
    const n1 = makeNode({ id: "n1", parentId: "g1", x: 132, y: 164 });
    const initialFlow = toFlowNodes([g1, n1], noopHandlers, null);

    const movedN1 = {
      ...initialFlow.find((n) => n.id === "n1")!,
      position: { x: 80, y: 90 },
    };

    const moves = collectMoveNodesPayload({
      movedFlowNodes: [movedN1],
      allFlowNodes: initialFlow,
      serverNodes: [g1, n1],
    });

    expect(moves).toEqual([{ id: "n1", x: 180, y: 190 }]);
  });
});

describe("Tab / Shift+Tab divergent positioning & ID allocation", () => {
  it("positions right child (Tab) and left predecessor (Shift+Tab) avoiding overlaps", () => {
    const anchor = makeNode({ id: "n1", x: 400, y: 200, width: 240, height: 140, parentId: "g1" });
    const existingRight = makeNode({ id: "n2", x: 728, y: 200, width: 240, height: 140 });

    const rightPos = computeDivergentNodePosition({
      anchor,
      direction: "right",
      existingNodes: [anchor, existingRight],
    });
    expect(rightPos).toEqual({ x: 728, y: 368, parentId: "g1" });

    const leftPos = computeDivergentNodePosition({
      anchor,
      direction: "left",
      existingNodes: [anchor, existingRight],
    });
    expect(leftPos).toEqual({ x: 72, y: 200, parentId: "g1" });
  });

  it("allocates next monotonic short IDs per prefix", () => {
    expect(nextElementId("n", ["n1", "n2", "n10", "g1"])).toBe("n11");
    expect(nextElementId("g", ["n1"])).toBe("g1");
    expect(nextElementId("e", ["e1", "e4"])).toBe("e5");
  });

  it("picks horizontal or vertical edge handles based on node positions", () => {
    const left = makeNode({ id: "n1", x: 0, y: 100 });
    const right = makeNode({ id: "n2", x: 340, y: 120 });
    const below = makeNode({ id: "n3", x: 20, y: 340 });

    expect(resolveEdgeHandles(left, right)).toEqual({
      sourceHandle: "right",
      targetHandle: "left",
    });
    expect(resolveEdgeHandles(right, left)).toEqual({
      sourceHandle: "left",
      targetHandle: "right",
    });
    expect(resolveEdgeHandles(left, below)).toEqual({
      sourceHandle: "bottom",
      targetHandle: "top",
    });
  });
});

describe("Agent refinement prompt & outline projection", () => {
  it("builds Agent prompt embedding canvas id, markdown, and canvas_mutate hint", () => {
    const detail: Pick<CanvasDetail, "canvas" | "markdown"> = {
      canvas: {
        id: 7,
        title: "Storage Engine Tradeoffs",
        description: "SQLite vs WAL",
        viewport: { x: 0, y: 0, zoom: 1 },
        createdAt: "2026-12-10T10:00:00.000Z",
        updatedAt: "2026-12-10T10:00:00.000Z",
      },
      markdown: "# Storage Engine Tradeoffs\n\n## 节点\n- [n1 · idea] Use SQLite WAL",
    };

    expect(buildCanvasThreadTitle(detail.canvas)).toBe("Canvas: Storage Engine Tradeoffs");
    const prompt = buildCanvasAgentPrompt(detail);
    expect(prompt).toContain("Thinking Canvas #7: Storage Engine Tradeoffs");
    expect(prompt).toContain("- [n1 · idea] Use SQLite WAL");
    expect(prompt).toContain("canvas_mutate({ id: 7");
  });

  it("builds hierarchical outline with incoming/outgoing edge counts", () => {
    const g1 = makeNode({ id: "g1", kind: "group", title: "Phase 1" });
    const n1 = makeNode({ id: "n1", parentId: "g1", title: "Idea A" });
    const n2 = makeNode({ id: "n2", parentId: null, title: "Idea B" });
    const e1 = makeEdge({ id: "e1", sourceId: "n1", targetId: "n2" });

    const outline = buildCanvasOutline([n2, n1, g1], [e1]);
    expect(
      outline.map((item) => [item.node.id, item.depth, item.incomingCount, item.outgoingCount]),
    ).toEqual([
      ["g1", 0, 0, 0],
      ["n1", 1, 0, 1],
      ["n2", 0, 1, 0],
    ]);
  });
});

describe("canvas inspector draft protection", () => {
  it("preserves dirty drafts and in-flight reverts across live updates", () => {
    const initial = makeNode({ title: "A", body: "Initial body" });
    const afterTypingB = updateCanvasDraftOverride({}, "body", "B", initial.body, false);
    const afterRevertInFlight = updateCanvasDraftOverride(
      afterTypingB,
      "body",
      "Initial body",
      initial.body,
      true,
    );
    expect(afterRevertInFlight.body).toBe("Initial body");

    // Stale submission B finishes while local value was reverted to Initial body
    const afterBCompletes = clearSubmittedCanvasDraftOverrides(afterRevertInFlight, { body: "B" });
    expect(afterBCompletes.body).toBe("Initial body");

    // Even if server briefly pushes B, user's reverted draft wins
    const resolved = resolveCanvasNodeDraftFields(
      makeNode({ title: "A", body: "B" }),
      afterBCompletes,
    );
    expect(resolved.body).toBe("Initial body");

    // Once Initial body commit completes, override clears cleanly
    const afterFinalCompletes = clearSubmittedCanvasDraftOverrides(afterBCompletes, {
      body: "Initial body",
    });
    expect(afterFinalCompletes.body).toBeUndefined();
  });

  it("submits revert to old server value while previous save is in flight and preserves draft until settled", () => {
    // Server=A -> submit B -> user reverts to A & blurs while B is in flight
    const overrideWithB = updateCanvasDraftOverride({}, "body", "B", "A", false);
    const overrideRevertedToA = updateCanvasDraftOverride(overrideWithB, "body", "A", "A", true);
    expect(overrideRevertedToA.body).toBe("A");

    // Must NOT skip RPC when isBusy=true even though nextValue === serverValue ("A")
    expect(
      shouldSubmitCanvasDraftField({
        nextValue: "A",
        serverValue: "A",
        isBusy: true,
        allowEmpty: true,
      }),
    ).toBe("submit");

    // When B finishes first, override "A" stays intact even if server temporarily pushes B
    const afterBResolves = clearSubmittedCanvasDraftOverrides(overrideRevertedToA, { body: "B" });
    expect(afterBResolves.body).toBe("A");
    expect(resolveCanvasNodeDraftFields(makeNode({ body: "B" }), afterBResolves).body).toBe("A");

    // When A finishes after B, override clears cleanly
    const afterAResolves = clearSubmittedCanvasDraftOverrides(afterBResolves, { body: "A" });
    expect(afterAResolves.body).toBeUndefined();

    // When not busy and unchanged, skip and clear
    expect(
      shouldSubmitCanvasDraftField({
        nextValue: "A",
        serverValue: "A",
        isBusy: false,
        allowEmpty: true,
      }),
    ).toBe("skip_and_clear");
  });
});

describe("revision-independent drag overrides", () => {
  it("keeps transient drag coordinates across server revision updates and clears only settled tokens", () => {
    const serverRev1 = [makeNode({ id: "n1", x: 100, y: 100, body: "v1" })];
    const serverRev2 = [makeNode({ id: "n1", x: 100, y: 100, body: "updated by agent" })];

    const transient: TransientFlowOverrides = {
      nextToken: 3,
      positions: new Map([["n1", { x: 260, y: 180, token: 2 }]]),
      sizes: EMPTY_TRANSIENT_OVERRIDES.sizes,
    };

    // Even when server revision advances and re-derives flowNodes, dragged position stays at (260, 180)
    const flowRev2 = applyTransientFlowOverrides(
      toFlowNodes(serverRev2, noopHandlers, null),
      transient,
    );
    expect(flowRev2[0]?.position).toEqual({ x: 260, y: 180 });
    expect(flowRev2[0]?.data.node.body).toBe("updated by agent");

    // Stale moveNodes (token 1) finishing does NOT clear newer drag (token 2)
    const afterStaleSettle = clearSettledTransientOverrides(
      transient,
      new Map([["n1", 1]]),
      new Map(),
    );
    expect(afterStaleSettle.positions.get("n1")).toEqual({ x: 260, y: 180, token: 2 });

    // Matching moveNodes (token 2) finishing clears transient override cleanly
    const afterCurrentSettle = clearSettledTransientOverrides(
      afterStaleSettle,
      new Map([["n1", 2]]),
      new Map(),
    );
    expect(afterCurrentSettle.positions.has("n1")).toBe(false);
    void serverRev1;
  });
});

describe("image nodes, multi-image placement, and annotation geometry", () => {
  it("maps image nodes to canvasImage flow node type and preserves measured dimensions for ReactFlow handles", () => {
    const imageNode = makeNode({
      id: "n5",
      kind: "image",
      title: "Landing screenshot",
      width: 376,
      height: 265,
      image: {
        attachmentId: "canvas-1-11111111-1111-4111-8111-111111111111",
        width: 1280,
        height: 720,
        annotations: [],
      },
    });
    const flowNodes = toFlowNodes([imageNode], noopHandlers, null);
    expect(flowNodes[0]?.type).toBe("canvasImage");
    expect(flowNodes[0]?.measured).toEqual({ width: 376, height: 265 });

    const withObserved = toFlowNodes(
      [imageNode],
      noopHandlers,
      null,
      new Set(["n5"]),
      new Map([["n5", { width: 378, height: 267 }]]),
    );
    expect(withObserved[0]?.measured).toEqual({ width: 378, height: 267 });

    const resized = applyTransientFlowOverrides(withObserved, {
      nextToken: 2,
      positions: new Map(),
      sizes: new Map([["n5", { width: 420, height: 310, token: 1 }]]),
    });
    expect(resized[0]?.measured).toEqual({ width: 420, height: 310 });
  });

  it("wraps multi-paragraph annotation text and splits multi-paragraph inline card edits", () => {
    expect(wrapAnnotationTextLines("第一段\n\n第二段\n第三行", "#1", 20, 16)).toEqual([
      "第一段",
      "",
      "第二段",
      "第三行",
    ]);
    expect(wrapAnnotationTextLines("   \n  ", "#2", 20, 16)).toEqual(["#2"]);

    const wrapped = wrapAnnotationTextLines("一二三四五六七八九十", "#1", 5, 16);
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.join("")).toBe("一二三四五六七八九十");

    expect(splitCanvasCardInlineText("卡片标题\n\n第一段说明\n第二段说明")).toEqual({
      title: "卡片标题",
      body: "第一段说明\n第二段说明",
    });
    expect(splitCanvasCardInlineText("单行标题")).toEqual({
      title: "单行标题",
      body: "",
    });
    expect(splitCanvasCardInlineText("   \n  ")).toBeNull();

    const baseAnnotations = [
      { id: "a1", kind: "pin" as const, x: 0.2, y: 0.3, color: "rose" as const, text: "Hi" },
      {
        id: "a2",
        kind: "freehand" as const,
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.4, y: 0.5 },
        ],
        color: "blue" as const,
        text: "",
      },
    ];
    expect(areCanvasAnnotationsEqual(baseAnnotations, [...baseAnnotations])).toBe(true);
    expect(
      areCanvasAnnotationsEqual(baseAnnotations, [
        { ...baseAnnotations[0]!, text: "Hi\nThere" },
        baseAnnotations[1]!,
      ]),
    ).toBe(false);
    expect(
      areCanvasAnnotationsEqual(baseAnnotations, [
        baseAnnotations[0]!,
        {
          id: "a2",
          kind: "freehand",
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.45, y: 0.5 },
          ],
          color: "blue",
          text: "",
        },
      ]),
    ).toBe(false);
  });

  it("allocates annotation IDs, normalizes rects, simplifies freehand strokes, and clamps translations", () => {
    expect(nextAnnotationId([{ id: "a1" }, { id: "a4" }])).toBe("a5");
    expect(normalizeAnnotationRect({ x: 0.7, y: 0.6 }, { x: 0.2, y: 0.1 })).toEqual({
      x: 0.2,
      y: 0.1,
      width: 0.5,
      height: 0.5,
    });

    const densePoints = Array.from({ length: 300 }, (_, i) => ({ x: i / 299, y: 0.5 }));
    const simplified = simplifyFreehandPoints(densePoints, 0.001, 50);
    expect(simplified.length).toBeLessThanOrEqual(50);
    expect(simplified[0]).toEqual({ x: 0, y: 0.5 });
    expect(simplified[simplified.length - 1]).toEqual({ x: 1, y: 0.5 });
    expect(buildFreehandSvgPath(simplified.slice(0, 3), 1000, 500)).toContain("M 0.0 250.0");

    const movedRect = translateCanvasAnnotation(
      {
        id: "a1",
        kind: "rect",
        x: 0.8,
        y: 0.8,
        width: 0.15,
        height: 0.15,
        color: "rose",
        text: "",
      },
      0.5,
      0.5,
    );
    expect(movedRect).toMatchObject({ x: 0.85, y: 0.85 });

    const movedArrow = translateCanvasAnnotation(
      { id: "a2", kind: "arrow", x: 0.1, y: 0.1, x2: 0.4, y2: 0.3, color: "blue", text: "" },
      -0.5,
      0.2,
    );
    expect(movedArrow).toMatchObject({ x: 0, y: 0.3, x2: 0.3, y2: 0.5 });
  });

  it("places single and multiple dropped images without overlap and derives clean titles", () => {
    const single = computeImageInsertPositions({
      origin: { x: 500, y: 400 },
      sizes: [{ width: 300, height: 200 }],
    });
    expect(single).toEqual([{ x: 350, y: 300 }]);

    const multi = computeImageInsertPositions({
      origin: { x: 500, y: 400 },
      sizes: [
        { width: 300, height: 200 },
        { width: 320, height: 220 },
      ],
    });
    expect(multi).toHaveLength(2);
    expect(multi[1]!.x).toBeGreaterThanOrEqual(multi[0]!.x + 320);

    expect(isCanvasImageFile({ name: "photo.png", type: "image/png" })).toBe(true);
    expect(isCanvasImageFile({ name: "photo.HEIC", type: "" })).toBe(true);
    expect(isCanvasImageFile({ name: "icon.svg", type: "image/svg+xml" })).toBe(false);
    expect(isCanvasImageFile({ name: "notes.txt", type: "text/plain" })).toBe(false);
    expect(deriveCanvasImageTitle({ name: "homepage-v2.png" }, "Image")).toBe("homepage-v2");
    expect(deriveCanvasImageTitle({ name: "image.png" }, "Image")).toBe("Image");
  });

  it("collects and segments inline text pointers and scopes canvas agent prompts with attached images", () => {
    const source = makeNode({ id: "n1", title: "把这个改成这个效果" });
    const imgTarget = makeNode({
      id: "n2",
      kind: "image",
      title: "首页截图",
      image: {
        attachmentId: "canvas-1-11111111-1111-4111-8111-111111111111",
        width: 1200,
        height: 800,
        annotations: [{ id: "a1", kind: "pin", x: 0.4, y: 0.5, color: "rose", text: "商品卡片" }],
      },
    });
    const refTarget = makeNode({ id: "n3", title: "https://jitter.video/template/card-flip/" });
    const unrelated = makeNode({ id: "n4", title: "Unrelated note" });

    const edges = [
      makeEdge({
        id: "e1",
        sourceId: "n1",
        targetId: "n2",
        kind: "ref",
        label: "这个 → #1",
        anchor: {
          field: "title",
          start: 1,
          end: 3,
          quote: "这个",
          targetAnnotationId: "a1",
          color: "rose",
        },
      }),
      makeEdge({
        id: "e2",
        sourceId: "n1",
        targetId: "n3",
        kind: "ref",
        label: "这个",
        anchor: {
          field: "title",
          start: 5,
          end: 7,
          quote: "这个",
          targetAnnotationId: null,
          color: "blue",
        },
      }),
    ];

    const nodesById = new Map([source, imgTarget, refTarget, unrelated].map((n) => [n.id, n]));
    const pointers = collectNodeTextPointers(source, edges, nodesById);
    expect(pointers).toHaveLength(2);
    expect(pointers[0]).toMatchObject({ index: 1, quote: "这个", targetAnnotationIndex: 1 });
    expect(pointers[1]).toMatchObject({ index: 2, quote: "这个", targetAnnotationIndex: null });
    expect(pickNextPointerColor(edges, "n1")).toBe("amber");

    const segments = segmentAnchoredText(source.title, pointers, "title");
    expect(segments.map((s) => s.type)).toEqual(["text", "pointer", "text", "pointer", "text"]);
    expect(segments.map((s) => s.text).join("")).toBe(source.title);

    const detail: CanvasDetail = {
      canvas: {
        id: 4,
        title: "gear-guide前端改进",
        description: "",
        viewport: { x: 0, y: 0, zoom: 1 },
        createdAt: "2026-12-15T00:00:00.000Z",
        updatedAt: "2026-12-15T00:00:00.000Z",
      },
      nodes: [source, imgTarget, refTarget, unrelated],
      edges,
      revision: 1,
      markdown: "",
    };
    const scoped = buildScopedCanvasDetail(detail, new Set(["n1"]));
    expect(scoped.nodes.map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
    expect(scoped.edges.map((e) => e.id)).toEqual(["e1", "e2"]);

    const prompt = buildCanvasAgentPrompt(scoped, {
      extraInstruction: "直接按图实现翻转动画",
      scopedSelection: true,
      attachedImages: [
        { nodeId: "n2", title: "首页截图", fileName: "n2-首页截图.png", annotationCount: 1 },
      ],
    });
    expect(prompt).toContain("直接按图实现翻转动画");
    expect(prompt).toContain("## Attached Canvas Images");
    expect(prompt).toContain("`n2-首页截图.png` (1 annotations rendered on image)");
    expect(prompt).toContain(
      "把「这个」(→ 图片 n2「首页截图」#1: 商品卡片)改成「这个」(→ n3「https://jitter.video/template/card-flip/」)效果",
    );
  });
});

describe("canvas undo", () => {
  /** Applies a patch as the environment does, cascades included. */
  const apply = (
    graph: CanvasGraph,
    patch: CanvasPatch,
    createdBy: "user" | "agent" = "user",
  ): CanvasGraph => {
    const gone = new Set(patch.deleteNodeIds);
    const nodes = new Map(
      graph.nodes
        .filter((node) => !gone.has(node.id))
        .map((node) => [
          node.id,
          node.parentId !== null && gone.has(node.parentId) ? { ...node, parentId: null } : node,
        ]),
    );
    const goneEdges = new Set(patch.deleteEdgeIds);
    const edges = new Map(
      graph.edges
        .filter(
          (edge) => !goneEdges.has(edge.id) && !gone.has(edge.sourceId) && !gone.has(edge.targetId),
        )
        .map((edge) => [edge.id, edge]),
    );
    for (const node of patch.nodes ?? []) {
      const id = node.id!;
      nodes.set(id, makeNode({ createdBy, ...nodes.get(id), ...(node as Partial<CanvasNode>) }));
    }
    for (const edge of patch.edges ?? []) {
      const id = edge.id!;
      edges.set(id, makeEdge({ createdBy, ...edges.get(id), ...(edge as Partial<CanvasEdge>) }));
    }
    return { nodes: [...nodes.values()], edges: [...edges.values()] };
  };
  const ids = (graph: CanvasGraph) => [...graph.nodes, ...graph.edges].map(({ id }) => id).sort();
  const base: CanvasGraph = { nodes: [makeNode()], edges: [] };
  const addIdea: CanvasPatch = {
    nodes: [{ id: "n2", kind: "idea", title: "New idea", x: 400, y: 120, parentId: null }],
    edges: [{ id: "e1", sourceId: "n1", targetId: "n2", kind: "flow" }],
  };
  const undo = (graph: CanvasGraph, entry: ReturnType<typeof recordCanvasEdit>) => {
    const plan = planCanvasUndo(graph, entry!);
    return { ...plan, graph: plan.patch ? apply(graph, plan.patch) : graph };
  };

  it("keeps what an agent added while and after the user edited, and redoes the edit", () => {
    // The agent's n9 landed between the graph on screen and the environment's answer.
    const during = apply(base, { nodes: [{ id: "n9", title: "Agent idea" }] }, "agent");
    const answer = apply(during, addIdea);
    const entry = recordCanvasEdit(base, answer, addIdea);
    const later = apply(
      answer,
      {
        nodes: [{ id: "n10", title: "More" }],
        edges: [{ id: "e9", sourceId: "n9", targetId: "n10" }],
      },
      "agent",
    );

    const undone = undo(later, entry);
    expect(undone.conflicts).toBe(0);
    expect(ids(undone.graph)).toEqual(["e9", "n1", "n10", "n9"]);

    const redone = undo(undone.graph, recordCanvasEdit(later, undone.graph, undone.patch!));
    expect(ids(redone.graph)).toEqual(["e1", "e9", "n1", "n10", "n2", "n9"]);
  });

  it("reverts only the fields the user changed", () => {
    const move: CanvasPatch = { nodes: [{ id: "n1", x: 500, y: 500 }] };
    const answer = apply(base, move);
    const entry = recordCanvasEdit(base, answer, move);
    const undone = undo(apply(answer, { nodes: [{ id: "n1", body: "Agent notes" }] }), entry);
    expect(undone.conflicts).toBe(0);
    expect(undone.graph.nodes[0]).toMatchObject({ x: 100, y: 120, body: "Agent notes" });
  });

  it("keeps a field someone else changed since and reports it", () => {
    const edit: CanvasPatch = { nodes: [{ id: "n1", title: "Mine", x: 500, y: 500 }] };
    const answer = apply(base, edit);
    const entry = recordCanvasEdit(base, answer, edit);
    const undone = undo(apply(answer, { nodes: [{ id: "n1", title: "Theirs", x: 900 }] }), entry);
    // The position moves as a whole: resetting y alone would put the node where nobody left it.
    expect(undone).toMatchObject({ conflicts: 1, patch: null });

    const titleOnly = undo(apply(answer, { nodes: [{ id: "n1", title: "Theirs" }] }), entry);
    expect(titleOnly.conflicts).toBe(1);
    expect(titleOnly.graph.nodes[0]).toMatchObject({ title: "Theirs", x: 100, y: 120 });
  });

  it.each<[string, CanvasPatch]>([
    ["was edited", { nodes: [{ id: "n2", body: "Agent notes" }] }],
    [
      "got a connection",
      { nodes: [{ id: "n9", title: "x" }], edges: [{ id: "e9", sourceId: "n2", targetId: "n9" }] },
    ],
  ])("keeps a node the user created once it %s", (_label, agentPatch) => {
    const answer = apply(base, addIdea);
    const later = apply(answer, agentPatch, "agent");
    const undone = undo(later, recordCanvasEdit(base, answer, addIdea));
    expect(undone.conflicts).toBe(1);
    expect(undone.graph).toEqual(later);
  });

  it("does not take over a node an agent created under the same id", () => {
    const answer = apply(apply(base, { nodes: [{ id: "n2", title: "Agent" }] }, "agent"), {
      nodes: [{ id: "n2", title: "New idea" }],
    });
    expect(recordCanvasEdit(base, answer, { nodes: [{ id: "n2", title: "New idea" }] })).toBeNull();
  });

  it("restores a deleted group with its connections, membership and anchors", () => {
    const graph: CanvasGraph = {
      nodes: [
        makeNode({ id: "g1", kind: "group" }),
        makeNode({ id: "n1", parentId: "g1" }),
        makeNode({ id: "n2" }),
      ],
      edges: [
        makeEdge({
          sourceId: "g1",
          anchor: {
            field: "title",
            start: 0,
            end: 2,
            quote: "Ex",
            targetAnnotationId: null,
            color: "rose",
          },
        }),
      ],
    };
    const patch: CanvasPatch = { deleteNodeIds: ["g1"] };
    const answer = apply(graph, patch);
    const entry = recordCanvasEdit(graph, answer, patch);
    const undone = undo(answer, entry);
    expect(undone.conflicts).toBe(0);
    expect(new Set(undone.graph.nodes)).toEqual(new Set(graph.nodes));
    expect(undone.graph.edges).toEqual(graph.edges);

    // The connection's other end is gone, so only the group can come back.
    const partial = undo(apply(answer, { deleteNodeIds: ["n2"] }), entry);
    expect(partial.conflicts).toBe(1);
    expect(ids(partial.graph)).toEqual(["g1", "n1"]);
  });

  it("reports an image whose file is gone instead of failing the whole undo", () => {
    const image = {
      attachmentId: "canvas-1-11111111-1111-4111-8111-111111111111",
      width: 800,
      height: 600,
      annotations: [],
    };
    const graph: CanvasGraph = {
      nodes: [makeNode({ kind: "image", image }), makeNode({ id: "n2" })],
      edges: [makeEdge()],
    };
    const patch: CanvasPatch = { deleteNodeIds: ["n1", "n2"] };
    const answer = apply(graph, patch);
    const undone = undo(answer, recordCanvasEdit(graph, answer, patch));
    expect(undone).toMatchObject({ conflicts: 0, lostImages: 1 });
    expect(ids(undone.graph)).toEqual(["n2"]);
  });
});
