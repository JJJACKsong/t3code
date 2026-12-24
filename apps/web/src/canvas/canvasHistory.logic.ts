import type {
  CanvasBatchMutateInput,
  CanvasDetail,
  CanvasEdge,
  CanvasEdgeInput,
  CanvasNode,
  CanvasNodeInput,
} from "@t3tools/contracts/canvas";

export type CanvasGraph = Pick<CanvasDetail, "nodes" | "edges">;
export type CanvasPatch = Pick<
  CanvasBatchMutateInput,
  "nodes" | "edges" | "deleteNodeIds" | "deleteEdgeIds"
>;

const NODE_FIELDS = [
  "kind",
  "title",
  "body",
  "parentId",
  "linkedTaskId",
  "image",
  "color",
  "x",
  "y",
  "width",
  "height",
] as const satisfies ReadonlyArray<keyof CanvasNode>;
const EDGE_FIELDS = [
  "sourceId",
  "targetId",
  "label",
  "kind",
  "anchor",
] as const satisfies ReadonlyArray<keyof CanvasEdge>;
const GEOMETRY_FIELDS = ["x", "y", "width", "height"] as const;
/** One field of a pair changed by someone else keeps the whole pair, or a node lands off both spots. */
const FIELD_PAIRS: Readonly<Record<string, string>> = {
  x: "y",
  y: "x",
  width: "height",
  height: "width",
};

type Fields = Readonly<Record<string, unknown>>;

/** `before` null: the edit created the element. `after` null: the edit deleted it. */
interface ElementChange {
  readonly id: string;
  readonly before: Fields | null;
  readonly after: Fields | null;
  /** Side effects of the edit, such as a group growing. Losing one is not worth a notice. */
  readonly implied: ReadonlySet<string>;
}

export interface CanvasHistoryEntry {
  readonly nodes: ReadonlyArray<ElementChange>;
  readonly edges: ReadonlyArray<ElementChange>;
}

export interface CanvasUndoPlan {
  /** Null when nothing of the entry can be reverted anymore. */
  readonly patch: CanvasPatch | null;
  /** Elements left as they are because someone else changed them since. */
  readonly conflicts: number;
  /** Images whose files left the environment together with their node. */
  readonly lostImages: number;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const byId = <T extends { readonly id: string }>(items: ReadonlyArray<T>) =>
  new Map(items.map((item) => [item.id, item]));
const pick = (element: object, fields: ReadonlyArray<string>): Fields =>
  Object.fromEntries(fields.map((field) => [field, (element as Fields)[field]]));

function touchedFields(
  patches: ReadonlyArray<CanvasNodeInput | CanvasEdgeInput> | undefined,
): Map<string, Set<string>> {
  const touched = new Map<string, Set<string>>();
  for (const { id, ...fields } of patches ?? []) {
    if (id === undefined) continue;
    touched.set(
      id,
      new Set(
        Object.entries(fields).flatMap(([field, value]) => (value === undefined ? [] : [field])),
      ),
    );
  }
  return touched;
}

function recordElements(input: {
  readonly before: ReadonlyArray<CanvasNode | CanvasEdge>;
  readonly after: ReadonlyArray<CanvasNode | CanvasEdge>;
  readonly fields: ReadonlyArray<string>;
  readonly touched: ReadonlyMap<string, ReadonlySet<string>>;
  readonly implied: ReadonlyMap<string, ReadonlySet<string>>;
  readonly removed: ReadonlySet<string>;
}): ElementChange[] {
  const before = byId(input.before);
  const after = byId(input.after);
  const none: ReadonlySet<string> = new Set();
  const changes: ElementChange[] = [];
  for (const id of new Set([...input.touched.keys(), ...input.implied.keys(), ...input.removed])) {
    const previous = before.get(id);
    const next = after.get(id);
    if (!previous) {
      // An agent can claim the same id first. Its element is not the user's to undo.
      if (next?.createdBy === "user") {
        changes.push({ id, before: null, after: pick(next, input.fields), implied: none });
      }
      continue;
    }
    if (!next) {
      if (input.removed.has(id)) {
        changes.push({ id, before: pick(previous, input.fields), after: null, implied: none });
      }
      continue;
    }
    const touched = input.touched.get(id) ?? none;
    const implied = input.implied.get(id) ?? none;
    const changed = input.fields.filter(
      (field) =>
        (touched.has(field) || implied.has(field)) &&
        !same((previous as unknown as Fields)[field], (next as unknown as Fields)[field]),
    );
    if (changed.length === 0) continue;
    changes.push({
      id,
      before: pick(previous, changed),
      after: pick(next, changed),
      implied: new Set(changed.filter((field) => !touched.has(field))),
    });
  }
  return changes;
}

/**
 * Records what one edit changed, from the graph it was made on and the environment's answer.
 * `patch` limits the record to the edit itself: the answer also carries whatever agents and other
 * clients changed in the meantime, and undo must never touch that.
 */
export function recordCanvasEdit(
  before: CanvasGraph,
  after: CanvasGraph,
  patch: CanvasPatch,
): CanvasHistoryEntry | null {
  const deletedNodes = new Set(patch.deleteNodeIds ?? []);
  const touchedNodes = touchedFields(patch.nodes);
  const touchedEdges = touchedFields(patch.edges);

  const impliedNodes = new Map<string, Set<string>>();
  for (const node of before.nodes) {
    if (node.parentId !== null && deletedNodes.has(node.parentId)) {
      impliedNodes.set(node.id, new Set(["parentId"]));
    }
  }
  const afterNodes = byId(after.nodes);
  for (const id of touchedNodes.keys()) {
    let parentId = afterNodes.get(id)?.parentId ?? null;
    while (parentId !== null) {
      const fields = impliedNodes.get(parentId) ?? new Set();
      for (const field of GEOMETRY_FIELDS) fields.add(field);
      impliedNodes.set(parentId, fields);
      parentId = afterNodes.get(parentId)?.parentId ?? null;
    }
  }

  const removedEdges = new Set(patch.deleteEdgeIds ?? []);
  const impliedEdges = new Map<string, Set<string>>();
  for (const edge of before.edges) {
    if (deletedNodes.has(edge.sourceId) || deletedNodes.has(edge.targetId)) {
      removedEdges.add(edge.id);
    } else if (touchedNodes.has(edge.sourceId) || touchedNodes.has(edge.targetId)) {
      impliedEdges.set(edge.id, new Set(["anchor"]));
    }
  }

  const nodes = recordElements({
    before: before.nodes,
    after: after.nodes,
    fields: NODE_FIELDS,
    touched: touchedNodes,
    implied: impliedNodes,
    removed: deletedNodes,
  });
  const edges = recordElements({
    before: before.edges,
    after: after.edges,
    fields: EDGE_FIELDS,
    touched: touchedEdges,
    implied: impliedEdges,
    removed: removedEdges,
  });
  return nodes.length > 0 || edges.length > 0 ? { nodes, edges } : null;
}

/** The fields still holding the edit's own value, and whether someone else changed another one. */
function revertedFields(change: ElementChange, current: object) {
  const before = change.before ?? {};
  const after = change.after ?? {};
  const now = current as Fields;
  const taken = new Set(
    Object.keys(before).filter(
      (field) => !same(now[field], after[field]) && !same(now[field], before[field]),
    ),
  );
  const kept = (field: string) => taken.has(field) || taken.has(FIELD_PAIRS[field] ?? "");
  return {
    fields: Object.fromEntries(
      Object.entries(before).filter(([field, value]) => !kept(field) && !same(now[field], value)),
    ),
    conflict: [...taken].some((field) => !change.implied.has(field)),
  };
}

/** Reverts one recorded edit on the current graph, leaving everything others did in place. */
export function planCanvasUndo(current: CanvasGraph, entry: CanvasHistoryEntry): CanvasUndoPlan {
  const nodes = byId(current.nodes);
  const edges = byId(current.edges);
  const attachments = new Set(
    current.nodes.flatMap((node) => (node.image ? [node.image.attachmentId] : [])),
  );
  let conflicts = 0;
  let lostImages = 0;

  const nodePatches = new Map<string, Fields>();
  const edgePatches = new Map<string, Fields>();
  const imageIsLost = (fields: Fields) => {
    const image = fields.image as CanvasNode["image"] | undefined;
    return image != null && !attachments.has(image.attachmentId);
  };

  for (const change of entry.nodes) {
    if (change.before === null) continue;
    const node = nodes.get(change.id);
    if (change.after === null) {
      if (node) conflicts += 1;
      else if (imageIsLost(change.before)) lostImages += 1;
      else nodePatches.set(change.id, change.before);
      continue;
    }
    if (!node) {
      if (Object.keys(change.before).some((field) => !change.implied.has(field))) conflicts += 1;
      continue;
    }
    const reverted = revertedFields(change, node);
    if (reverted.conflict) conflicts += 1;
    if (imageIsLost(reverted.fields)) {
      lostImages += 1;
    } else if (Object.keys(reverted.fields).length > 0) {
      nodePatches.set(change.id, reverted.fields);
    }
  }

  const deletedNodes = new Set<string>();
  const deletedEdges = new Set<string>();
  const keep = (deleted: Set<string>, id: string) => {
    deleted.delete(id);
    conflicts += 1;
  };
  for (const change of entry.nodes) {
    const node = change.before === null ? nodes.get(change.id) : undefined;
    if (!node) continue;
    // A group's bounds follow its children, so they say nothing about who edited it.
    const fields =
      node.kind === "group"
        ? NODE_FIELDS.filter((field) => !(GEOMETRY_FIELDS as readonly string[]).includes(field))
        : NODE_FIELDS;
    if (fields.every((field) => same(node[field], change.after?.[field]))) {
      deletedNodes.add(change.id);
    } else conflicts += 1;
  }
  for (const change of entry.edges) {
    const edge = change.before === null ? edges.get(change.id) : undefined;
    if (!edge) continue;
    if (EDGE_FIELDS.every((field) => same(edge[field], change.after?.[field]))) {
      deletedEdges.add(change.id);
    } else conflicts += 1;
  }
  const createdNodes = new Set(
    entry.nodes.flatMap((change) => (change.before === null ? [change.id] : [])),
  );
  // Deleting a node takes its connections along and orphans its children, so a node that others
  // attached something to stays, and so does what this edit attached to it.
  for (let settled = false; !settled;) {
    settled = true;
    for (const id of deletedNodes) {
      const attached =
        current.edges.some(
          (edge) => (edge.sourceId === id || edge.targetId === id) && !deletedEdges.has(edge.id),
        ) ||
        current.nodes.some(
          (node) =>
            node.parentId === id &&
            !deletedNodes.has(node.id) &&
            nodePatches.get(node.id)?.parentId === undefined,
        );
      if (!attached) continue;
      keep(deletedNodes, id);
      settled = false;
    }
    for (const id of deletedEdges) {
      const edge = edges.get(id)!;
      const endpointKept = [edge.sourceId, edge.targetId].some(
        (nodeId) => createdNodes.has(nodeId) && nodes.has(nodeId) && !deletedNodes.has(nodeId),
      );
      if (!endpointKept) continue;
      deletedEdges.delete(id);
      settled = false;
    }
  }

  const nodeKind = (id: string) =>
    deletedNodes.has(id) ? undefined : (nodePatches.get(id)?.kind ?? nodes.get(id)?.kind);
  for (const [id, fields] of nodePatches) {
    const parentId = fields.parentId as string | null | undefined;
    if (parentId == null || nodeKind(parentId) === "group") continue;
    if (nodes.has(id)) {
      const { parentId: _gone, ...rest } = fields;
      nodePatches.set(id, rest);
      conflicts += 1;
    } else {
      nodePatches.set(id, { ...fields, parentId: null });
    }
  }

  for (const change of entry.edges) {
    if (change.before === null) continue;
    const edge = edges.get(change.id);
    if (change.after === null) {
      const endpoints = [change.before.sourceId, change.before.targetId] as string[];
      if (edge) conflicts += 1;
      else if (endpoints.every((id) => nodeKind(id) !== undefined)) {
        edgePatches.set(change.id, change.before);
      } else if (lostImages === 0) conflicts += 1;
      continue;
    }
    if (!edge) {
      if (Object.keys(change.before).some((field) => !change.implied.has(field))) conflicts += 1;
      continue;
    }
    const reverted = revertedFields(change, edge);
    if (reverted.conflict) conflicts += 1;
    if (Object.keys(reverted.fields).length > 0) edgePatches.set(change.id, reverted.fields);
  }

  const toPatches = (patches: ReadonlyMap<string, Fields>) =>
    [...patches].flatMap(([id, fields]) =>
      Object.keys(fields).length > 0 ? [{ id, ...fields }] : [],
    );
  const patch = {
    nodes: toPatches(nodePatches),
    edges: toPatches(edgePatches),
    deleteNodeIds: [...deletedNodes],
    deleteEdgeIds: [...deletedEdges],
  } satisfies CanvasPatch;
  return {
    patch: Object.values(patch).some((items) => items.length > 0) ? patch : null,
    conflicts,
    lostImages,
  };
}
