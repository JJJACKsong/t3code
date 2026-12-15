import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import * as C from "./canvas.ts";
const isCanvasRef = Schema.is(C.CanvasRef);
const isCanvasElementId = Schema.is(C.CanvasElementId);
const isCanvasNodeInput = Schema.is(C.CanvasNodeInput);
const isCanvasBatchMutateInput = Schema.is(C.CanvasBatchMutateInput);
const node = (id: string, patch: Partial<C.CanvasNode> = {}): C.CanvasNode => ({
  id,
  canvasId: 1,
  kind: "idea",
  title: id,
  body: "",
  parentId: null,
  linkedTaskId: null,
  image: null,
  color: "neutral",
  x: 10,
  y: 20,
  width: 240,
  height: 140,
  createdBy: "user",
  createdAt: "now",
  updatedAt: "now",
  ...patch,
});
const edge = (
  sourceId: string,
  targetId: string,
  patch: Partial<C.CanvasEdge> = {},
): C.CanvasEdge => ({
  id: `e_${sourceId}_${targetId}`,
  canvasId: 1,
  sourceId,
  targetId,
  label: "leads to",
  kind: "flow",
  anchor: null,
  createdBy: "agent",
  createdAt: "now",
  updatedAt: "now",
  ...patch,
});
const canvas: C.Canvas = {
  id: 1,
  title: "Thinking",
  description: "Context",
  viewport: { x: 0, y: 0, zoom: 1 },
  createdAt: "now",
  updatedAt: "now",
};
const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
describe("canvas contracts", () => {
  it("rejects unusable IDs, non-finite geometry, empty titles and invalid dimensions", () => {
    for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(isCanvasRef({ id })).toBe(false);
    for (const id of ["", "x y", "1", "a/b", "a".repeat(65)])
      expect(isCanvasElementId(id)).toBe(false);
    for (const patch of [
      { x: Infinity },
      { y: NaN },
      { width: 0 },
      { height: -1 },
      { title: "  " },
      { kind: "unknown" },
    ])
      expect(isCanvasNodeInput(patch)).toBe(false);
    expect(
      isCanvasBatchMutateInput({
        id: 1,
        nodes: [
          { id: "n1", title: "Idea" },
          { id: "g1", kind: "group", title: "Group" },
        ],
        edges: [{ sourceId: "n1", targetId: "g1" }],
        autoLayout: true,
      }),
    ).toBe(true);
  });
  it("renders grouped semantic content, explicit relations and topology without geometry by default", () => {
    const detail = {
      canvas,
      nodes: [
        node("n4"),
        node("n2", { parentId: "g1", body: "Evidence\nmore", linkedTaskId: 7 }),
        node("g1", { kind: "group" }),
        node("n1"),
        node("n3"),
      ],
      edges: [edge("n1", "n2"), edge("n1", "n3")],
    };
    const text = C.renderCanvasMarkdown(detail);
    expect(text).toContain("5 个节点 · 2 条关系");
    expect(text).toContain("[g1 · group] g1\n  - [n2 · idea] n2 · 看板 #7");
    expect(text).toContain("    Evidence\n    more");
    expect(text).toContain("n1 --[leads to]--> n2");
    expect(text).toContain("起点: n1");
    expect(text).toContain("终点: n2, n3");
    expect(text).toContain("分支点: n1");
    expect(text).toContain("独立发散点: n4");
    expect(text).not.toContain("geometry");
    expect(C.renderCanvasMarkdown(detail, { includeGeometry: true })).toContain(
      "geometry: (10, 20) 240 × 140",
    );
  });
  it.each(["LR", "TB"] as const)(
    "lays out deterministic %s layers, cycles, nested groups and isolated nodes without sibling overlaps",
    (direction) => {
      const nodes = [
        node("g1", { kind: "group" }),
        node("g2", { kind: "group", parentId: "g1" }),
        node("n1", { parentId: "g2" }),
        node("n2", { parentId: "g2", width: 310 }),
        node("n3", { parentId: "g1" }),
        node("n4"),
        node("n5"),
        node("n6"),
      ];
      const edges = [edge("n1", "n2"), edge("n2", "n1"), edge("n2", "n3"), edge("n3", "n4")];
      const result = C.layoutCanvasGraph(nodes, edges, { direction }),
        boxes = new Map(result.map((r) => [r.id, r]));
      expect(result).toEqual(
        C.layoutCanvasGraph(nodes.toReversed(), edges.toReversed(), { direction }),
      );
      expect(result).toHaveLength(nodes.length);
      for (const n of nodes) {
        const box = boxes.get(n.id)!;
        expect(Number.isFinite(box.x + box.y + box.width + box.height)).toBe(true);
        if (n.parentId) {
          const parent = boxes.get(n.parentId)!;
          expect(box.x).toBeGreaterThanOrEqual(parent.x + 32);
          expect(box.y).toBeGreaterThanOrEqual(parent.y + 64);
          expect(box.x + box.width).toBeLessThanOrEqual(parent.x + parent.width - 32);
          expect(box.y + box.height).toBeLessThanOrEqual(parent.y + parent.height - 32);
        }
        for (const other of nodes)
          if (n.id !== other.id && n.parentId === other.parentId)
            expect(overlap(box, boxes.get(other.id)!)).toBe(false);
      }
      expect(boxes.get("n4")![direction === "LR" ? "x" : "y"]).toBeGreaterThan(
        boxes.get("g1")![direction === "LR" ? "x" : "y"],
      );
    },
  );
  it("handles empty graphs and malformed parent cycles safely", () => {
    expect(C.layoutCanvasGraph([], [])).toEqual([]);
    const nodes = [
      node("g1", { kind: "group", parentId: "g2" }),
      node("g2", { kind: "group", parentId: "g1" }),
      node("n1", { parentId: "missing" }),
    ];
    const result = C.layoutCanvasGraph(nodes, []);
    expect(result.every(Boolean)).toBe(true);
    expect(result).toHaveLength(3);
    expect(C.renderCanvasMarkdown({ canvas, nodes, edges: [] })).toContain("[g1 · group]");
  });
  it("validates image nodes, annotation geometry, sizing, and markdown summaries", () => {
    const validImage: C.CanvasImageData = {
      attachmentId: "canvas-1-12345678-1234-4123-8123-1234567890ab",
      width: 1440,
      height: 900,
      annotations: [
        { id: "a1", kind: "pin", x: 0.42, y: 0.18, color: "rose", text: "Increase headline size" },
        {
          id: "a2",
          kind: "rect",
          x: 0.1,
          y: 0.6,
          width: 0.5,
          height: 0.25,
          color: "blue",
          text: "Tight spacing",
        },
        {
          id: "a3",
          kind: "arrow",
          x: 0.2,
          y: 0.3,
          x2: 0.5,
          y2: 0.5,
          color: "amber",
          text: "Align button",
        },
        { id: "a4", kind: "text", x: 0.7, y: 0.2, color: "green", text: "Keep this" },
        {
          id: "a5",
          kind: "freehand",
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.3, y: 0.2 },
          ],
          color: "purple",
          text: "Sketch",
        },
      ],
    };
    expect(isCanvasNodeInput({ kind: "image", title: "Mockup", image: validImage })).toBe(true);
    expect(
      isCanvasNodeInput({
        kind: "image",
        title: "Bad pin",
        image: {
          ...validImage,
          annotations: [{ id: "a1", kind: "pin", x: 1.5, y: 0.2, color: "rose", text: "" }],
        },
      }),
    ).toBe(false);
    expect(
      isCanvasNodeInput({
        kind: "image",
        title: "Bad freehand",
        image: {
          ...validImage,
          annotations: [
            { id: "a1", kind: "freehand", points: [{ x: 0.1, y: 0.1 }], color: "rose", text: "" },
          ],
        },
      }),
    ).toBe(false);
    const sized = C.computeCanvasImageNodeSize(1440, 900);
    expect(sized.width).toBeGreaterThan(240);
    expect(sized.height).toBeGreaterThan(180);
    const md = C.renderCanvasMarkdown({
      canvas,
      nodes: [node("n1", { kind: "image", title: "Login Mockup", image: validImage })],
      edges: [],
    });
    expect(md).toContain("[n1 · image] Login Mockup");
    expect(md).toContain("1440×900 · 5 条批注");
    expect(md).toContain("#1 [pin @ 42%,18%] Increase headline size");
    expect(md).toContain("#2 [rect @ 10%,60%→60%,85%] Tight spacing");
    expect(md).toContain("#3 [arrow @ 20%,30%→50%,50%] Align button");
    expect(md).toContain("#4 [text @ 70%,20%] Keep this");
    expect(md).toContain("#5 [freehand @ 10%,10%..30%,20%] Sketch");

    const multilineMd = C.renderCanvasMarkdown({
      canvas,
      nodes: [
        node("n2", {
          kind: "image",
          title: "Card Flip Spec",
          image: {
            ...validImage,
            annotations: [
              {
                id: "a1",
                kind: "pin",
                x: 0.5,
                y: 0.5,
                color: "rose",
                text: "第一段：点击卡片时翻转\n\n第二段：展开详情弹窗",
              },
            ],
          },
        }),
      ],
      edges: [],
    });
    expect(multilineMd).toContain(
      "  - #1 [pin @ 50%,50%] 第一段：点击卡片时翻转\n\n    第二段：展开详情弹窗",
    );

    const shifted = C.reconcileCanvasEdgeAnchor(
      {
        field: "title",
        start: 1,
        end: 3,
        quote: "这个",
        targetAnnotationId: "a1",
        color: "rose",
      },
      "把这里的这个做成翻转动画",
    );
    expect(shifted).toMatchObject({ start: 4, end: 6, quote: "这个" });
    expect(
      C.reconcileCanvasEdgeAnchor(
        {
          field: "title",
          start: 0,
          end: 2,
          quote: "不存在",
          targetAnnotationId: null,
          color: "blue",
        },
        "把这里的这个做成翻转动画",
      ),
    ).toBeNull();

    const pointerMd = C.renderCanvasMarkdown({
      canvas,
      nodes: [
        node("n1", { title: "把这个改成这个效果" }),
        node("n2", {
          kind: "image",
          title: "卡片原图",
          image: {
            ...validImage,
            annotations: [
              { id: "a1", kind: "pin", x: 0.5, y: 0.5, color: "rose", text: "翻转卡片" },
            ],
          },
        }),
        node("n3", { title: "https://jitter.video/template/card-flip/" }),
      ],
      edges: [
        edge("n1", "n2", {
          id: "e1",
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
        edge("n1", "n3", {
          id: "e2",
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
      ],
    });
    expect(pointerMd).toContain(
      "把「这个」(→ 图片 n2「卡片原图」#1: 翻转卡片)改成「这个」(→ n3「https://jitter.video/template/card-flip/」)效果",
    );
  });
});
