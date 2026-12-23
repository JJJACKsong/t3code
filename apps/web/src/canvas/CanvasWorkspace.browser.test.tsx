import {
  EnvironmentId,
  type CanvasBatchMutateInput,
  type CanvasDetail,
  type CanvasEdge,
  type CanvasNode,
} from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../test/render";
import { canvasEnvironment } from "./canvasAtoms";
import { CanvasWorkspace } from "./CanvasWorkspace";

const environmentId = EnvironmentId.make("environment-canvas");
const at = "2026-12-23T00:00:00.000Z";

const node = (id: string, title: string, x: number): CanvasNode => ({
  id,
  canvasId: 1,
  kind: "idea",
  title,
  body: "",
  parentId: null,
  linkedTaskId: null,
  image: null,
  color: "neutral",
  x,
  y: 80,
  width: 200,
  height: 100,
  createdBy: "user",
  createdAt: at,
  updatedAt: at,
});

const initial: CanvasDetail = {
  canvas: {
    id: 1,
    title: "Board",
    description: "",
    viewport: { x: 1, y: 1, zoom: 1 },
    createdAt: at,
    updatedAt: at,
  },
  nodes: [node("n1", "First idea", 40)],
  edges: [],
  revision: 1,
  markdown: "",
};

/** An environment holding one canvas, which an agent can also write to. */
async function renderCanvas() {
  const registry = AtomRegistry.make();
  const detailAtom = Atom.make(AsyncResult.success<CanvasDetail>(initial));
  const write = (input: Omit<CanvasBatchMutateInput, "id">, createdBy: "user" | "agent") => {
    const detail = AsyncResult.getOrThrow(registry.get(detailAtom));
    const nodes = new Map(detail.nodes.map((item) => [item.id, item]));
    const edges = new Map(detail.edges.map((item) => [item.id, item]));
    for (const id of input.deleteNodeIds ?? []) nodes.delete(id);
    for (const id of input.deleteEdgeIds ?? []) edges.delete(id);
    for (const patch of input.nodes ?? []) {
      nodes.set(patch.id!, {
        ...node(patch.id!, "", 0),
        createdBy,
        ...nodes.get(patch.id!),
        ...(patch as Partial<CanvasNode>),
      });
    }
    for (const patch of input.edges ?? []) {
      edges.set(patch.id!, {
        canvasId: 1,
        label: "",
        kind: "flow",
        anchor: null,
        createdBy,
        createdAt: at,
        updatedAt: at,
        ...edges.get(patch.id!),
        ...patch,
      } as CanvasEdge);
    }
    const next = {
      ...detail,
      nodes: [...nodes.values()],
      edges: [...edges.values()].filter(
        (edge) => nodes.has(edge.sourceId) && nodes.has(edge.targetId),
      ),
      revision: detail.revision + 1,
    };
    registry.set(detailAtom, AsyncResult.success(next));
    return next;
  };
  const snapshot = vi
    .spyOn(canvasEnvironment, "snapshot")
    .mockReturnValue(
      Atom.make(AsyncResult.success({ canvases: [initial.canvas], revision: 1 })) as never,
    );
  const get = vi.spyOn(canvasEnvironment, "get").mockReturnValue(detailAtom as never);
  const batchMutate = vi
    .spyOn(canvasEnvironment.batchMutate, "run")
    .mockImplementation((_registry, { input }) => Effect.sync(() => write(input, "user")));
  const screen = await render(
    <RegistryContext.Provider value={registry}>
      <div className="flex" style={{ width: 1000, height: 600 }}>
        <CanvasWorkspace environmentId={environmentId} onOpenLinkedTask={() => {}} />
      </div>
    </RegistryContext.Provider>,
  );
  return {
    screen,
    batchMutate,
    agent: (input: Omit<CanvasBatchMutateInput, "id">) => act(() => void write(input, "agent")),
    nodeIds: () => AsyncResult.getOrThrow(registry.get(detailAtom)).nodes.map(({ id }) => id),
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      for (const spy of [snapshot, get, batchMutate]) spy.mockRestore();
    },
  };
}

it("undoes only the user's own edit, and keeps shortcuts after the focused node is gone", async () => {
  await using canvas = await renderCanvas();
  const { screen } = canvas;
  await userEvent.click(screen.getByText("First idea"));
  await userEvent.keyboard("{Delete}");
  await expect.poll(canvas.nodeIds).toEqual([]);

  await canvas.agent({ nodes: [{ id: "n9", title: "Agent idea", x: 400, y: 80 }] });
  await expect.element(screen.getByText("Agent idea")).toBeVisible();

  await userEvent.keyboard("{Control>}z{/Control}");
  await expect.element(screen.getByText("First idea")).toBeVisible();
  await expect.element(screen.getByText("Agent idea")).toBeVisible();
  expect(canvas.nodeIds().toSorted()).toEqual(["n1", "n9"]);
});

it("leaves Enter, Tab and Delete to a focused control", async () => {
  await using canvas = await renderCanvas();
  const { screen } = canvas;
  await userEvent.click(screen.getByText("First idea"));
  const control = screen.getByRole("button", { name: "Markdown" });
  (control.element() as HTMLElement).focus();
  await userEvent.keyboard("{Delete}{Backspace}{Tab}");
  await expect.element(control).not.toHaveFocus();
  expect(canvas.batchMutate).not.toHaveBeenCalled();

  await userEvent.click(screen.getByText("First idea"));
  await userEvent.keyboard("{Tab}");
  await expect.element(screen.getByRole("textbox", { name: "Node title" })).toHaveFocus();
  expect(canvas.nodeIds()).toHaveLength(2);
});
