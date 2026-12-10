import * as C from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as ServerConfig from "../config.ts";

export class CanvasStore extends Context.Service<
  CanvasStore,
  {
    readonly list: () => Effect.Effect<C.CanvasSnapshot, C.CanvasError>;
    readonly get: (input: C.CanvasRef) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly create: (input: C.CanvasCreateInput) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly update: (input: C.CanvasUpdateInput) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly delete: (input: C.CanvasRef) => Effect.Effect<void, C.CanvasError>;
    readonly batchMutate: (
      input: C.CanvasBatchMutateInput,
    ) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly moveNodes: (
      input: C.CanvasMoveNodesInput,
    ) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
  }
>()("t3/canvas/CanvasStore") {}
const invalid = () => new C.CanvasError({ reason: "invalid_input" });
const isCanvasError = Schema.is(C.CanvasError);
const decodeCreate = Schema.decodeEffect(C.CanvasCreateInput);
const decodeUpdate = Schema.decodeEffect(C.CanvasUpdateInput);
const decodeBatch = Schema.decodeEffect(C.CanvasBatchMutateInput);
const decodeMoves = Schema.decodeEffect(C.CanvasMoveNodesInput);
const storageError = (cause: unknown) =>
  isCanvasError(cause) ? cause : new C.CanvasError({ reason: "storage", cause });
const canvasColumns = `id, title, description, viewport_x AS "viewportX", viewport_y AS "viewportY", viewport_zoom AS "viewportZoom", created_at AS "createdAt", updated_at AS "updatedAt"`;
const nodeColumns = {
  id: "id",
  canvasId: "canvas_id",
  kind: "kind",
  title: "title",
  body: "body",
  parentId: "parent_id",
  linkedTaskId: "linked_task_id",
  color: "color",
  x: "x",
  y: "y",
  width: "width",
  height: "height",
  createdBy: "created_by",
  createdAt: "created_at",
  updatedAt: "updated_at",
} as const;
const edgeColumns = {
  id: "id",
  canvasId: "canvas_id",
  sourceId: "source_id",
  targetId: "target_id",
  label: "label",
  kind: "kind",
  createdBy: "created_by",
  createdAt: "created_at",
  updatedAt: "updated_at",
} as const;
const selectColumns = (columns: Record<string, string>) =>
  Object.entries(columns)
    .map(([key, column]) => `${column} AS "${key}"`)
    .join(", ");
type CanvasRow = Omit<C.Canvas, "viewport"> & {
  viewportX: number;
  viewportY: number;
  viewportZoom: number;
};
const fromRow = ({ viewportX, viewportY, viewportZoom, ...row }: CanvasRow): C.Canvas => ({
  ...row,
  viewport: { x: viewportX, y: viewportY, zoom: viewportZoom },
});
const validateGraph = (nodes: Map<string, C.CanvasNode>, edges: Map<string, C.CanvasEdge>) => {
  for (const node of nodes.values()) {
    const seen = new Set([node.id]);
    let parentId = node.parentId;
    while (parentId !== null) {
      const parent = nodes.get(parentId);
      if (!parent || parent.kind !== "group" || seen.has(parentId)) throw invalid();
      seen.add(parentId);
      parentId = parent.parentId;
    }
  }
  for (const edge of edges.values())
    if (edge.sourceId === edge.targetId || !nodes.has(edge.sourceId) || !nodes.has(edge.targetId))
      throw invalid();
};
const overlap = (
  a: Pick<C.CanvasNode, "x" | "y" | "width" | "height">,
  b: Pick<C.CanvasNode, "x" | "y" | "width" | "height">,
) =>
  a.x < b.x + b.width + 24 &&
  a.x + a.width + 24 > b.x &&
  a.y < b.y + b.height + 24 &&
  a.y + a.height + 24 > b.y;
const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`PRAGMA journal_mode = WAL`;
  yield* sql`PRAGMA foreign_keys = ON`;
  yield* sql`PRAGMA busy_timeout = 5000`;
  yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS canvases (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    viewport_x REAL NOT NULL DEFAULT 0, viewport_y REAL NOT NULL DEFAULT 0, viewport_zoom REAL NOT NULL DEFAULT 1 CHECK(viewport_zoom>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS canvas_nodes (
    id TEXT NOT NULL, canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('idea','question','decision','note','group')), title TEXT NOT NULL, body TEXT NOT NULL,
    parent_id TEXT, linked_task_id INTEGER, color TEXT NOT NULL CHECK(color IN ('neutral','blue','green','amber','rose')),
    x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL CHECK(width>0), height REAL NOT NULL CHECK(height>0),
    created_by TEXT NOT NULL CHECK(created_by IN ('user','agent')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(canvas_id,id))`);
  yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS canvas_edges (
    id TEXT NOT NULL, canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE, source_id TEXT NOT NULL, target_id TEXT NOT NULL,
    label TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('flow','branch','conflict','ref')), created_by TEXT NOT NULL CHECK(created_by IN ('user','agent')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(canvas_id,id), CHECK(source_id<>target_id),
    FOREIGN KEY(canvas_id,source_id) REFERENCES canvas_nodes(canvas_id,id) ON DELETE CASCADE,
    FOREIGN KEY(canvas_id,target_id) REFERENCES canvas_nodes(canvas_id,id) ON DELETE CASCADE)`);
  yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS canvas_unparent AFTER DELETE ON canvas_nodes BEGIN
    UPDATE canvas_nodes SET parent_id=NULL WHERE canvas_id=OLD.canvas_id AND parent_id=OLD.id; END`);
  yield* sql`CREATE INDEX IF NOT EXISTS canvas_nodes_parent ON canvas_nodes(canvas_id,parent_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS canvas_edges_source ON canvas_edges(canvas_id,source_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS canvas_edges_target ON canvas_edges(canvas_id,target_id)`;
  yield* sql`CREATE TABLE IF NOT EXISTS canvas_revision (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL)`;
  yield* sql`INSERT OR IGNORE INTO canvas_revision VALUES (1,0)`;
  yield* sql`CREATE TABLE IF NOT EXISTS canvas_sequences (canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE, prefix TEXT NOT NULL, value INTEGER NOT NULL, PRIMARY KEY(canvas_id,prefix))`;
  const revision = Effect.fn("CanvasStore.revision")(function* () {
    const [row] = yield* sql<{ revision: number }>`SELECT revision FROM canvas_revision WHERE id=1`;
    return row!.revision;
  });
  const checkRef = Schema.decodeEffect(C.CanvasRef);
  const get = Effect.fn("CanvasStore.get")(
    function* (input: C.CanvasRef) {
      input = yield* checkRef(input).pipe(Effect.mapError(invalid));
      const [row] = yield* sql.unsafe<CanvasRow>(
        `SELECT ${canvasColumns} FROM canvases WHERE id=?`,
        [input.id],
      );
      if (!row) return yield* new C.CanvasError({ reason: "not_found" });
      const canvas = fromRow(row);
      const nodes = yield* sql.unsafe<C.CanvasNode>(
        `SELECT ${selectColumns(nodeColumns)} FROM canvas_nodes WHERE canvas_id=? ORDER BY id`,
        [input.id],
      );
      const edges = yield* sql.unsafe<C.CanvasEdge>(
        `SELECT ${selectColumns(edgeColumns)} FROM canvas_edges WHERE canvas_id=? ORDER BY id`,
        [input.id],
      );
      return {
        canvas,
        nodes,
        edges,
        revision: yield* revision(),
        markdown: C.renderCanvasMarkdown({ canvas, nodes, edges }),
      };
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const list = Effect.fn("CanvasStore.list")(
    function* () {
      const rows = yield* sql.unsafe<CanvasRow>(
        `SELECT ${canvasColumns} FROM canvases ORDER BY id`,
      );
      return { canvases: rows.map(fromRow), revision: yield* revision() };
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const changed = Effect.fn("CanvasStore.changed")(function* (id: number, at: string) {
    yield* sql`UPDATE canvases SET updated_at=${at} WHERE id=${id}`;
    yield* sql`UPDATE canvas_revision SET revision=revision+1 WHERE id=1`;
    return yield* get({ id });
  });
  const create = Effect.fn("CanvasStore.create")(
    function* (input: C.CanvasCreateInput) {
      input = yield* decodeCreate(input).pipe(Effect.mapError(invalid));
      const at = DateTime.formatIso(yield* DateTime.now);
      const [row] = yield* sql<{
        id: number;
      }>`INSERT INTO canvases (title,description,created_at,updated_at) VALUES (${input.title.trim()},${input.description ?? ""},${at},${at}) RETURNING id`;
      return yield* changed(row!.id, at);
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const update = Effect.fn("CanvasStore.update")(
    function* (input: C.CanvasUpdateInput) {
      input = yield* decodeUpdate(input).pipe(Effect.mapError(invalid));
      const { canvas } = yield* get(input);
      const viewport = input.viewport ?? canvas.viewport;
      yield* sql`UPDATE canvases SET title=${input.title?.trim() ?? canvas.title}, description=${input.description ?? canvas.description}, viewport_x=${viewport.x}, viewport_y=${viewport.y}, viewport_zoom=${viewport.zoom} WHERE id=${input.id}`;
      return yield* changed(input.id, DateTime.formatIso(yield* DateTime.now));
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const remove = Effect.fn("CanvasStore.delete")(
    function* (input: C.CanvasRef) {
      yield* get(input);
      yield* sql`DELETE FROM canvases WHERE id=${input.id}`;
      yield* sql`UPDATE canvas_revision SET revision=revision+1 WHERE id=1`;
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const saveNode = Effect.fn("CanvasStore.saveNode")(function* (node: C.CanvasNode) {
    const entries = Object.entries(nodeColumns);
    yield* sql.unsafe(
      `INSERT INTO canvas_nodes (${entries.map(([, c]) => c).join(",")}) VALUES (${entries.map(() => "?").join(",")}) ON CONFLICT(canvas_id,id) DO UPDATE SET ${entries
        .filter(([k]) => k !== "id" && k !== "canvasId")
        .map(([, c]) => `${c}=excluded.${c}`)
        .join(",")}`,
      entries.map(([k]) => node[k as keyof C.CanvasNode]),
    );
  });
  const saveEdge = Effect.fn("CanvasStore.saveEdge")(function* (edge: C.CanvasEdge) {
    const entries = Object.entries(edgeColumns);
    yield* sql.unsafe(
      `INSERT INTO canvas_edges (${entries.map(([, c]) => c).join(",")}) VALUES (${entries.map(() => "?").join(",")}) ON CONFLICT(canvas_id,id) DO UPDATE SET ${entries
        .filter(([k]) => k !== "id" && k !== "canvasId")
        .map(([, c]) => `${c}=excluded.${c}`)
        .join(",")}`,
      entries.map(([k]) => edge[k as keyof C.CanvasEdge]),
    );
  });
  const batchMutate = Effect.fn("CanvasStore.batchMutate")(
    function* (input: C.CanvasBatchMutateInput) {
      input = yield* decodeBatch(input).pipe(Effect.mapError(invalid));
      const detail = yield* get(input),
        at = DateTime.formatIso(yield* DateTime.now);
      const nodes = new Map(detail.nodes.map((n) => [n.id, n])),
        edges = new Map(detail.edges.map((e) => [e.id, e]));
      const oldNodes = new Map(nodes),
        oldEdges = new Map(edges);
      const reserved = new Set([
        ...(input.nodes ?? []).flatMap((n) => (n.id ? [n.id] : [])),
        ...(input.edges ?? []).flatMap((e) => (e.id ? [e.id] : [])),
      ]);
      const nextId = Effect.fn("CanvasStore.nextId")(function* (prefix: string) {
        let id: string;
        do {
          const [row] = yield* sql<{
            value: number;
          }>`INSERT INTO canvas_sequences (canvas_id,prefix,value) VALUES (${input.id},${prefix},1) ON CONFLICT(canvas_id,prefix) DO UPDATE SET value=value+1 RETURNING value`;
          id = `${prefix}${row!.value}`;
        } while (nodes.has(id) || edges.has(id) || reserved.has(id));
        return id;
      });
      for (const id of input.deleteNodeIds ?? []) {
        nodes.delete(id);
        for (const n of nodes.values())
          if (n.parentId === id) nodes.set(n.id, { ...n, parentId: null, updatedAt: at });
        for (const e of edges.values())
          if (e.sourceId === id || e.targetId === id) edges.delete(e.id);
      }
      for (const id of input.deleteEdgeIds ?? []) edges.delete(id);
      const place = new Set<string>();
      const assigned = new Set<string>();
      for (const patch of input.nodes ?? []) {
        const id = patch.id ?? (yield* nextId(patch.kind === "group" ? "g" : "n"));
        if (assigned.has(id)) return yield* invalid();
        assigned.add(id);
        const old = nodes.get(id);
        if (!old && !patch.title) return yield* invalid();
        const node: C.CanvasNode = {
          id,
          canvasId: input.id,
          kind: "idea",
          title: patch.title ?? "",
          body: "",
          parentId: null,
          linkedTaskId: null,
          color: "neutral",
          x: 0,
          y: 0,
          width: patch.kind === "group" ? 560 : 240,
          height: patch.kind === "group" ? 360 : 140,
          createdBy: input.actor ?? "user",
          createdAt: at,
          ...old,
          ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
          updatedAt: at,
        };
        nodes.set(id, node);
        if (!old && (patch.x === undefined || patch.y === undefined)) place.add(id);
      }
      assigned.clear();
      for (const patch of input.edges ?? []) {
        const id = patch.id ?? (yield* nextId("e"));
        if (assigned.has(id)) return yield* invalid();
        assigned.add(id);
        const old = edges.get(id);
        const sourceId = patch.sourceId ?? old?.sourceId,
          targetId = patch.targetId ?? old?.targetId;
        if (!sourceId || !targetId) return yield* invalid();
        edges.set(id, {
          id,
          canvasId: input.id,
          label: "",
          kind: "flow",
          createdBy: input.actor ?? "user",
          createdAt: at,
          ...old,
          ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
          sourceId,
          targetId,
          updatedAt: at,
        });
      }
      yield* Effect.try({ try: () => validateGraph(nodes, edges), catch: invalid });
      const depth = (n: C.CanvasNode) => {
        let count = 0,
          p = n.parentId;
        while (p) {
          count++;
          p = nodes.get(p)!.parentId;
        }
        return count;
      };
      for (const node of [...nodes.values()]
        .filter((n) => place.has(n.id))
        .sort((a, b) => depth(a) - depth(b))) {
        const ancestors = new Set<string>();
        let p = node.parentId;
        while (p) {
          ancestors.add(p);
          p = nodes.get(p)!.parentId;
        }
        const parent = nodes.get(node.parentId ?? "");
        let x = (parent?.x ?? 0) + (parent ? 32 : 0),
          y = (parent?.y ?? 0) + (parent ? 64 : 0);
        const obstacles = [...nodes.values()].filter(
          (n) => n.id !== node.id && !ancestors.has(n.id) && !place.has(n.id),
        );
        const descendants = (n: C.CanvasNode) => {
          let p = n.parentId;
          while (p) {
            if (p === node.id) return true;
            p = nodes.get(p)!.parentId;
          }
          return false;
        };
        const peers = obstacles.filter((n) => !descendants(n));
        // Jump below each colliding rectangle; work is bounded by the number of obstacles.
        for (let i = 0; i <= peers.length; i++) {
          const hit = peers.find((n) => overlap({ ...node, x, y }, n));
          if (!hit) break;
          y = hit.y + hit.height + 48;
        }
        nodes.set(node.id, { ...node, x, y });
        place.delete(node.id);
      }
      // Grow ancestors bottom-up, preserving manually positioned children and group origins.
      for (const group of [...nodes.values()]
        .filter((n) => n.kind === "group")
        .sort((a, b) => depth(b) - depth(a))) {
        const children = [...nodes.values()].filter((n) => n.parentId === group.id);
        if (!children.length) continue;
        const x = Math.min(group.x, ...children.map((n) => n.x - 32)),
          y = Math.min(group.y, ...children.map((n) => n.y - 64));
        const right = Math.max(group.x + group.width, ...children.map((n) => n.x + n.width + 32)),
          bottom = Math.max(group.y + group.height, ...children.map((n) => n.y + n.height + 32));
        if (
          x !== group.x ||
          y !== group.y ||
          right !== group.x + group.width ||
          bottom !== group.y + group.height
        )
          nodes.set(group.id, {
            ...group,
            x,
            y,
            width: right - x,
            height: bottom - y,
            updatedAt: at,
          });
      }
      if (input.autoLayout)
        for (const geometry of C.layoutCanvasGraph([...nodes.values()], [...edges.values()], input))
          nodes.set(geometry.id, { ...nodes.get(geometry.id)!, ...geometry, updatedAt: at });
      for (const id of oldEdges.keys())
        if (!edges.has(id))
          yield* sql`DELETE FROM canvas_edges WHERE canvas_id=${input.id} AND id=${id}`;
      for (const id of oldNodes.keys())
        if (!nodes.has(id))
          yield* sql`DELETE FROM canvas_nodes WHERE canvas_id=${input.id} AND id=${id}`;
      for (const node of nodes.values()) if (node !== oldNodes.get(node.id)) yield* saveNode(node);
      for (const edge of edges.values()) if (edge !== oldEdges.get(edge.id)) yield* saveEdge(edge);
      return yield* changed(input.id, at);
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const moveNodes = Effect.fn("CanvasStore.moveNodes")(
    function* (input: C.CanvasMoveNodesInput) {
      input = yield* decodeMoves(input).pipe(Effect.mapError(invalid));
      const detail = yield* get(input);
      if (input.moves.some((m) => !detail.nodes.some((n) => n.id === m.id)))
        return yield* new C.CanvasError({ reason: "not_found" });
      return yield* batchMutate({ id: input.id, nodes: input.moves });
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  return CanvasStore.of({ list, get, create, update, delete: remove, batchMutate, moveNodes });
});
export const layerFromPath = (filename: string) =>
  Layer.effect(CanvasStore, make).pipe(
    Layer.provide(NodeSqliteClient.layer({ filename, writerWorker: filename !== ":memory:" })),
  );
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig,
      fs = yield* FileSystem.FileSystem,
      path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(config.canvasDbPath), { recursive: true });
    return layerFromPath(config.canvasDbPath);
  }),
);
