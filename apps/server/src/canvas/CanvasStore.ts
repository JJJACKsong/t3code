// oxlint-disable effecttsgo/node-builtin-import -- atomic attachment claim renames and cleanup operate directly on attachmentsDir.
import * as NodeFS from "node:fs";
import * as CanvasContract from "@t3tools/contracts/canvas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  parseThreadSegmentFromAttachmentId,
  planAttachmentClaim,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";

export class CanvasStore extends Context.Service<
  CanvasStore,
  {
    readonly list: () => Effect.Effect<CanvasContract.CanvasSnapshot, CanvasContract.CanvasError>;
    readonly get: (
      input: CanvasContract.CanvasRef,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly create: (
      input: CanvasContract.CanvasCreateInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly update: (
      input: CanvasContract.CanvasUpdateInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly delete: (
      input: CanvasContract.CanvasRef,
    ) => Effect.Effect<void, CanvasContract.CanvasError>;
    readonly batchMutate: (
      input: CanvasContract.CanvasBatchMutateInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly moveNodes: (
      input: CanvasContract.CanvasMoveNodesInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
  }
>()("t3/canvas/CanvasStore") {}
const invalid = () => new CanvasContract.CanvasError({ reason: "invalid_input" });
const isCanvasError = Schema.is(CanvasContract.CanvasError);
const decodeCreate = Schema.decodeEffect(CanvasContract.CanvasCreateInput);
const decodeUpdate = Schema.decodeEffect(CanvasContract.CanvasUpdateInput);
const decodeBatch = Schema.decodeEffect(CanvasContract.CanvasBatchMutateInput);
const decodeMoves = Schema.decodeEffect(CanvasContract.CanvasMoveNodesInput);
const imageDataJson = Schema.fromJsonString(CanvasContract.CanvasImageData);
const decodeImageJson = Schema.decodeUnknownSync(imageDataJson);
const encodeImageJson = Schema.encodeSync(imageDataJson);
const edgeAnchorJson = Schema.fromJsonString(CanvasContract.CanvasEdgeAnchor);
const decodeEdgeAnchorJson = Schema.decodeUnknownSync(edgeAnchorJson);
const encodeEdgeAnchorJson = Schema.encodeSync(edgeAnchorJson);
const storageError = (cause: unknown) =>
  isCanvasError(cause) ? cause : new CanvasContract.CanvasError({ reason: "storage", cause });
const canvasColumns = `id, title, description, viewport_x AS "viewportX", viewport_y AS "viewportY", viewport_zoom AS "viewportZoom", created_at AS "createdAt", updated_at AS "updatedAt"`;
const nodeColumns = {
  id: "id",
  canvasId: "canvas_id",
  kind: "kind",
  title: "title",
  body: "body",
  parentId: "parent_id",
  linkedTaskId: "linked_task_id",
  imageJson: "image_json",
  color: "color",
  x: "x",
  y: "y",
  width: "width",
  height: "height",
  createdBy: "created_by",
  createdAt: "created_at",
  updatedAt: "updated_at",
} as const;
type CanvasNodeRow = Omit<CanvasContract.CanvasNode, "image"> & {
  readonly imageJson: string | null;
};
const fromNodeRow = ({ imageJson, ...row }: CanvasNodeRow): CanvasContract.CanvasNode => ({
  ...row,
  image: imageJson === null ? null : decodeImageJson(imageJson),
});
const toNodeRow = (node: CanvasContract.CanvasNode): CanvasNodeRow => {
  const { image, ...rest } = node;
  return { ...rest, imageJson: image === null ? null : encodeImageJson(image) };
};
const canvasAttachmentSegment = (canvasId: number) => `canvas-${canvasId}`;
const removeCanvasAttachmentFiles = (
  attachmentsDir: string | undefined,
  canvasId: number,
  attachmentIds: Iterable<string>,
) => {
  if (!attachmentsDir) return;
  const expectedSegment = canvasAttachmentSegment(canvasId);
  for (const attachmentId of attachmentIds) {
    if (parseThreadSegmentFromAttachmentId(attachmentId) !== expectedSegment) continue;
    const filePath = resolveAttachmentPathById({ attachmentsDir, attachmentId });
    if (!filePath) continue;
    try {
      NodeFS.unlinkSync(filePath);
    } catch {
      continue;
    }
    try {
      NodeFS.unlinkSync(`${filePath}.txt`);
    } catch {
      continue;
    }
  }
};
const edgeColumns = {
  id: "id",
  canvasId: "canvas_id",
  sourceId: "source_id",
  targetId: "target_id",
  label: "label",
  kind: "kind",
  anchorJson: "anchor_json",
  createdBy: "created_by",
  createdAt: "created_at",
  updatedAt: "updated_at",
} as const;
type CanvasEdgeRow = Omit<CanvasContract.CanvasEdge, "anchor"> & {
  readonly anchorJson: string | null;
};
const fromEdgeRow = ({ anchorJson, ...row }: CanvasEdgeRow): CanvasContract.CanvasEdge => ({
  ...row,
  anchor: anchorJson === null ? null : decodeEdgeAnchorJson(anchorJson),
});
const toEdgeRow = (edge: CanvasContract.CanvasEdge): CanvasEdgeRow => {
  const { anchor, ...rest } = edge;
  return { ...rest, anchorJson: anchor === null ? null : encodeEdgeAnchorJson(anchor) };
};
const selectColumns = (columns: Record<string, string>) =>
  Object.entries(columns)
    .map(([key, column]) => `${column} AS "${key}"`)
    .join(", ");
type CanvasRow = Omit<CanvasContract.Canvas, "viewport"> & {
  viewportX: number;
  viewportY: number;
  viewportZoom: number;
};
const fromRow = ({
  viewportX,
  viewportY,
  viewportZoom,
  ...row
}: CanvasRow): CanvasContract.Canvas => ({
  ...row,
  viewport: { x: viewportX, y: viewportY, zoom: viewportZoom },
});
const validateGraph = (
  nodes: Map<string, CanvasContract.CanvasNode>,
  edges: Map<string, CanvasContract.CanvasEdge>,
) => {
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
  a: Pick<CanvasContract.CanvasNode, "x" | "y" | "width" | "height">,
  b: Pick<CanvasContract.CanvasNode, "x" | "y" | "width" | "height">,
) =>
  a.x < b.x + b.width + 24 &&
  a.x + a.width + 24 > b.x &&
  a.y < b.y + b.height + 24 &&
  a.y + a.height + 24 > b.y;
const make = Effect.fn("CanvasStore.make")(function* (attachmentsDir?: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`PRAGMA journal_mode = WAL`;
  yield* sql`PRAGMA foreign_keys = ON`;
  yield* sql`PRAGMA busy_timeout = 5000`;
  yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS canvases (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    viewport_x REAL NOT NULL DEFAULT 0, viewport_y REAL NOT NULL DEFAULT 0, viewport_zoom REAL NOT NULL DEFAULT 1 CHECK(viewport_zoom>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  const nodesTableDef = `CREATE TABLE IF NOT EXISTS canvas_nodes (
    id TEXT NOT NULL, canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('idea','question','decision','note','group','image')), title TEXT NOT NULL, body TEXT NOT NULL,
    parent_id TEXT, linked_task_id INTEGER, image_json TEXT, color TEXT NOT NULL CHECK(color IN ('neutral','blue','green','amber','rose')),
    x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL CHECK(width>0), height REAL NOT NULL CHECK(height>0),
    created_by TEXT NOT NULL CHECK(created_by IN ('user','agent')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(canvas_id,id))`;
  yield* sql.unsafe(nodesTableDef);
  const [existingNodesTable] = yield* sql<{
    sql: string | null;
  }>`SELECT sql FROM sqlite_master WHERE type='table' AND name='canvas_nodes'`;
  const tableSql = existingNodesTable?.sql ?? "";
  if (!tableSql.includes("'image'") || !tableSql.includes("image_json")) {
    const columns = yield* sql<{ name: string }>`PRAGMA table_info(canvas_nodes)`;
    const hasImageJson = columns.some((column) => column.name === "image_json");
    // SQLite cannot alter CHECK constraints in place; rebuild canvas_nodes with FKs temporarily paused.
    yield* sql`PRAGMA foreign_keys = OFF`;
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql.unsafe(`CREATE TABLE canvas_nodes_next (
            id TEXT NOT NULL, canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
            kind TEXT NOT NULL CHECK(kind IN ('idea','question','decision','note','group','image')), title TEXT NOT NULL, body TEXT NOT NULL,
            parent_id TEXT, linked_task_id INTEGER, image_json TEXT, color TEXT NOT NULL CHECK(color IN ('neutral','blue','green','amber','rose')),
            x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL CHECK(width>0), height REAL NOT NULL CHECK(height>0),
            created_by TEXT NOT NULL CHECK(created_by IN ('user','agent')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(canvas_id,id))`);
          yield* sql.unsafe(
            `INSERT INTO canvas_nodes_next (id,canvas_id,kind,title,body,parent_id,linked_task_id,image_json,color,x,y,width,height,created_by,created_at,updated_at)
             SELECT id,canvas_id,kind,title,body,parent_id,linked_task_id,${hasImageJson ? "image_json" : "NULL"},color,x,y,width,height,created_by,created_at,updated_at FROM canvas_nodes`,
          );
          yield* sql`DROP TABLE canvas_nodes`;
          yield* sql`ALTER TABLE canvas_nodes_next RENAME TO canvas_nodes`;
        }),
      )
      .pipe(Effect.ensuring(sql`PRAGMA foreign_keys = ON`.pipe(Effect.ignore)));
  }
  yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS canvas_edges (
    id TEXT NOT NULL, canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE, source_id TEXT NOT NULL, target_id TEXT NOT NULL,
    label TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('flow','branch','conflict','ref')), anchor_json TEXT, created_by TEXT NOT NULL CHECK(created_by IN ('user','agent')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(canvas_id,id), CHECK(source_id<>target_id),
    FOREIGN KEY(canvas_id,source_id) REFERENCES canvas_nodes(canvas_id,id) ON DELETE CASCADE,
    FOREIGN KEY(canvas_id,target_id) REFERENCES canvas_nodes(canvas_id,id) ON DELETE CASCADE)`);
  const edgeTableCols = yield* sql<{ name: string }>`PRAGMA table_info(canvas_edges)`;
  if (!edgeTableCols.some((column) => column.name === "anchor_json")) {
    yield* sql`ALTER TABLE canvas_edges ADD COLUMN anchor_json TEXT`;
  }
  yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS canvas_unparent AFTER DELETE ON canvas_nodes BEGIN
    UPDATE canvas_nodes SET parent_id=NULL WHERE canvas_id=OLD.canvas_id AND parent_id=OLD.id; END`);
  yield* sql`CREATE INDEX IF NOT EXISTS canvas_nodes_parent ON canvas_nodes(canvas_id,parent_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS canvas_edges_source ON canvas_edges(canvas_id,source_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS canvas_edges_target ON canvas_edges(canvas_id,target_id)`;
  yield* sql`CREATE TABLE IF NOT EXISTS canvas_revision (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL)`;
  yield* sql`INSERT OR IGNORE INTO canvas_revision VALUES (1,0)`;
  yield* sql`CREATE TABLE IF NOT EXISTS canvas_sequences (canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE, prefix TEXT NOT NULL, value INTEGER NOT NULL, PRIMARY KEY(canvas_id,prefix))`;
  const revision = Effect.fn("CanvasStore.revision")(function* () {
    const [row] = yield* sql<{
      revision: number;
    }>`SELECT revision FROM canvas_revision WHERE id=1`;
    return row!.revision;
  });
  const checkRef = Schema.decodeEffect(CanvasContract.CanvasRef);
  const get = Effect.fn("CanvasStore.get")(
    function* (input: CanvasContract.CanvasRef) {
      input = yield* checkRef(input).pipe(Effect.mapError(invalid));
      const [row] = yield* sql.unsafe<CanvasRow>(
        `SELECT ${canvasColumns} FROM canvases WHERE id=?`,
        [input.id],
      );
      if (!row) return yield* new CanvasContract.CanvasError({ reason: "not_found" });
      const canvas = fromRow(row);
      const nodeRows = yield* sql.unsafe<CanvasNodeRow>(
        `SELECT ${selectColumns(nodeColumns)} FROM canvas_nodes WHERE canvas_id=? ORDER BY id`,
        [input.id],
      );
      const nodes = nodeRows.map(fromNodeRow);
      const edgeRows = yield* sql.unsafe<CanvasEdgeRow>(
        `SELECT ${selectColumns(edgeColumns)} FROM canvas_edges WHERE canvas_id=? ORDER BY id`,
        [input.id],
      );
      const edges = edgeRows.map(fromEdgeRow);
      return {
        canvas,
        nodes,
        edges,
        revision: yield* revision(),
        markdown: CanvasContract.renderCanvasMarkdown({ canvas, nodes, edges }),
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
    function* (input: CanvasContract.CanvasCreateInput) {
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
    function* (input: CanvasContract.CanvasUpdateInput) {
      input = yield* decodeUpdate(input).pipe(Effect.mapError(invalid));
      const { canvas } = yield* get(input);
      const viewport = input.viewport ?? canvas.viewport;
      yield* sql`UPDATE canvases SET title=${input.title?.trim() ?? canvas.title}, description=${input.description ?? canvas.description}, viewport_x=${viewport.x}, viewport_y=${viewport.y}, viewport_zoom=${viewport.zoom} WHERE id=${input.id}`;
      return yield* changed(input.id, DateTime.formatIso(yield* DateTime.now));
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const remove = Effect.fn("CanvasStore.delete")(function* (input: CanvasContract.CanvasRef) {
    const removedAttachmentIds = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const detail = yield* get(input);
          yield* sql`DELETE FROM canvases WHERE id=${input.id}`;
          yield* sql`UPDATE canvas_revision SET revision=revision+1 WHERE id=1`;
          return detail.nodes.flatMap((node) => (node.image ? [node.image.attachmentId] : []));
        }),
      )
      .pipe(Effect.mapError(storageError));
    removeCanvasAttachmentFiles(attachmentsDir, input.id, removedAttachmentIds);
  });
  const saveNode = Effect.fn("CanvasStore.saveNode")(function* (node: CanvasContract.CanvasNode) {
    const row = toNodeRow(node);
    const entries = Object.entries(nodeColumns);
    yield* sql.unsafe(
      `INSERT INTO canvas_nodes (${entries.map(([, c]) => c).join(",")}) VALUES (${entries.map(() => "?").join(",")}) ON CONFLICT(canvas_id,id) DO UPDATE SET ${entries
        .filter(([k]) => k !== "id" && k !== "canvasId")
        .map(([, c]) => `${c}=excluded.${c}`)
        .join(",")}`,
      entries.map(([k]) => row[k as keyof CanvasNodeRow]),
    );
  });
  const saveEdge = Effect.fn("CanvasStore.saveEdge")(function* (edge: CanvasContract.CanvasEdge) {
    const row = toEdgeRow(edge);
    const entries = Object.entries(edgeColumns);
    yield* sql.unsafe(
      `INSERT INTO canvas_edges (${entries.map(([, c]) => c).join(",")}) VALUES (${entries.map(() => "?").join(",")}) ON CONFLICT(canvas_id,id) DO UPDATE SET ${entries
        .filter(([k]) => k !== "id" && k !== "canvasId")
        .map(([, c]) => `${c}=excluded.${c}`)
        .join(",")}`,
      entries.map(([k]) => row[k as keyof CanvasEdgeRow]),
    );
  });
  const batchMutate = Effect.fn("CanvasStore.batchMutate")(function* (
    input: CanvasContract.CanvasBatchMutateInput,
  ) {
    const decoded = yield* decodeBatch(input).pipe(Effect.mapError(invalid));
    const { detail, orphanedAttachmentIds } = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const detail = yield* get(decoded),
            at = DateTime.formatIso(yield* DateTime.now);
          const nodes = new Map(detail.nodes.map((n) => [n.id, n])),
            edges = new Map(detail.edges.map((e) => [e.id, e]));
          const oldNodes = new Map(nodes),
            oldEdges = new Map(edges);
          const reserved = new Set([
            ...(decoded.nodes ?? []).flatMap((n) => (n.id ? [n.id] : [])),
            ...(decoded.edges ?? []).flatMap((e) => (e.id ? [e.id] : [])),
          ]);
          const nextId = Effect.fn("CanvasStore.nextId")(function* (prefix: string) {
            let id: string;
            do {
              const [row] = yield* sql<{
                value: number;
              }>`INSERT INTO canvas_sequences (canvas_id,prefix,value) VALUES (${decoded.id},${prefix},1) ON CONFLICT(canvas_id,prefix) DO UPDATE SET value=value+1 RETURNING value`;
              id = `${prefix}${row!.value}`;
            } while (nodes.has(id) || edges.has(id) || reserved.has(id));
            return id;
          });
          for (const id of decoded.deleteNodeIds ?? []) {
            nodes.delete(id);
            for (const n of nodes.values())
              if (n.parentId === id) nodes.set(n.id, { ...n, parentId: null, updatedAt: at });
            for (const e of edges.values())
              if (e.sourceId === id || e.targetId === id) edges.delete(e.id);
          }
          for (const id of decoded.deleteEdgeIds ?? []) edges.delete(id);
          const place = new Set<string>();
          const assigned = new Set<string>();
          const expectedSegment = canvasAttachmentSegment(decoded.id);
          const existingAttachmentIds = new Set(
            [...oldNodes.values()].flatMap((n) => (n.image ? [n.image.attachmentId] : [])),
          );
          const pendingClaims = new Map<
            string,
            { readonly finalId: string; readonly currentPath: string; readonly finalPath: string }
          >();
          for (const patch of decoded.nodes ?? []) {
            const id = patch.id ?? (yield* nextId(patch.kind === "group" ? "g" : "n"));
            if (assigned.has(id)) return yield* invalid();
            assigned.add(id);
            const old = nodes.get(id);
            if (!old && !patch.title) return yield* invalid();
            const nextKind = patch.kind ?? old?.kind ?? "idea";
            let nextImage = patch.image !== undefined ? patch.image : (old?.image ?? null);
            if (nextKind === "image" && nextImage === null) return yield* invalid();
            if (nextImage !== null) {
              const annotationIds = new Set(nextImage.annotations.map((a) => a.id));
              if (annotationIds.size !== nextImage.annotations.length) return yield* invalid();
              const attachmentId = nextImage.attachmentId;
              const segment = parseThreadSegmentFromAttachmentId(attachmentId);
              if (segment === PENDING_ATTACHMENT_THREAD_SEGMENT) {
                if (!attachmentsDir) return yield* invalid();
                const existingPlan = pendingClaims.get(attachmentId);
                if (existingPlan) {
                  nextImage = { ...nextImage, attachmentId: existingPlan.finalId };
                } else {
                  const claim = planAttachmentClaim({
                    attachmentsDir,
                    threadId: expectedSegment,
                    attachmentId,
                  });
                  if (!claim.ok) return yield* invalid();
                  pendingClaims.set(attachmentId, claim);
                  nextImage = { ...nextImage, attachmentId: claim.finalId };
                }
              } else if (segment === expectedSegment) {
                if (
                  attachmentsDir &&
                  !existingAttachmentIds.has(attachmentId) &&
                  !resolveAttachmentPathById({ attachmentsDir, attachmentId })
                ) {
                  return yield* invalid();
                }
              } else {
                return yield* invalid();
              }
            }
            const defaultSize =
              nextKind === "group"
                ? { width: 560, height: 360 }
                : nextKind === "image" && nextImage !== null
                  ? CanvasContract.computeCanvasImageNodeSize(nextImage.width, nextImage.height)
                  : { width: 240, height: 140 };
            const node: CanvasContract.CanvasNode = {
              id,
              canvasId: decoded.id,
              kind: "idea",
              title: patch.title ?? "",
              body: "",
              parentId: null,
              linkedTaskId: null,
              color: "neutral",
              x: 0,
              y: 0,
              width: defaultSize.width,
              height: defaultSize.height,
              createdBy: decoded.actor ?? "user",
              createdAt: at,
              ...old,
              ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
              image: nextImage,
              updatedAt: at,
            };
            nodes.set(id, node);
            if (!old && (patch.x === undefined || patch.y === undefined)) place.add(id);
          }
          assigned.clear();
          for (const patch of decoded.edges ?? []) {
            const id = patch.id ?? (yield* nextId("e"));
            if (assigned.has(id)) return yield* invalid();
            assigned.add(id);
            const old = edges.get(id);
            const sourceId = patch.sourceId ?? old?.sourceId,
              targetId = patch.targetId ?? old?.targetId;
            if (!sourceId || !targetId) return yield* invalid();
            const nextAnchor = patch.anchor !== undefined ? patch.anchor : (old?.anchor ?? null);
            if (nextAnchor !== null && nextAnchor.end <= nextAnchor.start) return yield* invalid();
            edges.set(id, {
              id,
              canvasId: decoded.id,
              label: "",
              kind: "flow",
              createdBy: decoded.actor ?? "user",
              createdAt: at,
              ...old,
              ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
              sourceId,
              targetId,
              anchor: nextAnchor,
              updatedAt: at,
            });
          }
          // Reconcile text-pointer edge anchors whenever source text or target image annotations changed.
          for (const [edgeId, edge] of edges.entries()) {
            if (!edge.anchor) continue;
            const sourceNode = nodes.get(edge.sourceId);
            const targetNode = nodes.get(edge.targetId);
            if (!sourceNode || !targetNode) continue;
            const sourceText = edge.anchor.field === "title" ? sourceNode.title : sourceNode.body;
            let reconciled = CanvasContract.reconcileCanvasEdgeAnchor(edge.anchor, sourceText);
            if (reconciled && reconciled.targetAnnotationId !== null) {
              const targetHasAnnotation =
                targetNode.image?.annotations.some(
                  (ann) => ann.id === reconciled!.targetAnnotationId,
                ) ?? false;
              if (!targetHasAnnotation) {
                reconciled = { ...reconciled, targetAnnotationId: null };
              }
            }
            const changedAnchor =
              reconciled === null
                ? true
                : reconciled.start !== edge.anchor.start ||
                  reconciled.end !== edge.anchor.end ||
                  reconciled.targetAnnotationId !== edge.anchor.targetAnnotationId;
            if (changedAnchor) {
              edges.set(edgeId, { ...edge, anchor: reconciled, updatedAt: at });
            }
          }
          yield* Effect.try({ try: () => validateGraph(nodes, edges), catch: invalid });
          const depth = (n: CanvasContract.CanvasNode) => {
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
            const descendants = (n: CanvasContract.CanvasNode) => {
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
            const right = Math.max(
                group.x + group.width,
                ...children.map((n) => n.x + n.width + 32),
              ),
              bottom = Math.max(
                group.y + group.height,
                ...children.map((n) => n.y + n.height + 32),
              );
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
          if (decoded.autoLayout)
            for (const geometry of CanvasContract.layoutCanvasGraph(
              [...nodes.values()],
              [...edges.values()],
              decoded,
            ))
              nodes.set(geometry.id, { ...nodes.get(geometry.id)!, ...geometry, updatedAt: at });
          const renamedClaims: Array<{
            readonly currentPath: string;
            readonly finalPath: string;
          }> = [];
          return yield* Effect.gen(function* () {
            yield* Effect.try({
              try: () => {
                for (const claim of pendingClaims.values()) {
                  NodeFS.renameSync(claim.currentPath, claim.finalPath);
                  renamedClaims.push(claim);
                }
              },
              catch: storageError,
            });
            for (const id of oldEdges.keys())
              if (!edges.has(id))
                yield* sql`DELETE FROM canvas_edges WHERE canvas_id=${decoded.id} AND id=${id}`;
            for (const id of oldNodes.keys())
              if (!nodes.has(id))
                yield* sql`DELETE FROM canvas_nodes WHERE canvas_id=${decoded.id} AND id=${id}`;
            for (const node of nodes.values())
              if (node !== oldNodes.get(node.id)) yield* saveNode(node);
            for (const edge of edges.values())
              if (edge !== oldEdges.get(edge.id)) yield* saveEdge(edge);
            const nextDetail = yield* changed(decoded.id, at);
            const nextAttachmentIds = new Set(
              nextDetail.nodes.flatMap((n) => (n.image ? [n.image.attachmentId] : [])),
            );
            const orphanedAttachmentIds = [...existingAttachmentIds].filter(
              (attachmentId) => !nextAttachmentIds.has(attachmentId),
            );
            return { detail: nextDetail, orphanedAttachmentIds };
          }).pipe(
            Effect.onError(() =>
              Effect.sync(() => {
                for (const claim of renamedClaims.toReversed()) {
                  try {
                    NodeFS.renameSync(claim.finalPath, claim.currentPath);
                  } catch {
                    continue;
                  }
                }
              }),
            ),
          );
        }),
      )
      .pipe(Effect.mapError(storageError));
    removeCanvasAttachmentFiles(attachmentsDir, decoded.id, orphanedAttachmentIds);
    return detail;
  });
  const moveNodes = Effect.fn("CanvasStore.moveNodes")(
    function* (input: CanvasContract.CanvasMoveNodesInput) {
      input = yield* decodeMoves(input).pipe(Effect.mapError(invalid));
      const detail = yield* get(input);
      if (input.moves.some((m) => !detail.nodes.some((n) => n.id === m.id)))
        return yield* new CanvasContract.CanvasError({ reason: "not_found" });
      return yield* batchMutate({ id: input.id, nodes: input.moves });
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  return CanvasStore.of({ list, get, create, update, delete: remove, batchMutate, moveNodes });
});
export const layerFromPath = (filename: string, options?: { readonly attachmentsDir?: string }) =>
  Layer.effect(CanvasStore, make(options?.attachmentsDir)).pipe(
    Layer.provide(NodeSqliteClient.layer({ filename, writerWorker: filename !== ":memory:" })),
  );
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig,
      fs = yield* FileSystem.FileSystem,
      path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(config.canvasDbPath), { recursive: true });
    return layerFromPath(config.canvasDbPath, { attachmentsDir: config.attachmentsDir });
  }),
);
