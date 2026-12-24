import { describe, expect, it } from "@effect/vitest";
import * as CanvasContract from "@t3tools/contracts/canvas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as Store from "./CanvasStore.ts";
const run = <A, E>(effect: Effect.Effect<A, E, Store.CanvasStore>) =>
  effect.pipe(Effect.provide(Store.layerFromPath(":memory:")));
describe("CanvasStore", () => {
  it.effect(
    "persists CRUD, partial updates, short IDs, relationships and one revision per batch",
    () =>
      run(
        Effect.gen(function* () {
          const store = yield* Store.CanvasStore;
          expect(yield* store.list()).toEqual({ canvases: [], revision: 0 });
          const {
            canvas: { id },
          } = yield* store.create({ title: " Graph ", description: "context" });
          expect(
            (yield* store.update({ id, viewport: { x: -10, y: 20, zoom: 1.5 }, title: "Changed" }))
              .canvas,
          ).toMatchObject({
            title: "Changed",
            description: "context",
            viewport: { x: -10, y: 20, zoom: 1.5 },
          });
          const first = yield* store.batchMutate({
            id,
            actor: "agent",
            nodes: [
              { title: "First", body: "why", linkedTaskId: 9 },
              { title: "Second", kind: "question", color: "blue" },
            ],
            edges: [{ sourceId: "n1", targetId: "n2", label: "then", kind: "branch" }],
          });
          expect(first.revision).toBe(3);
          expect(first.nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
          expect(first.nodes[0]).toMatchObject({
            createdBy: "agent",
            body: "why",
            linkedTaskId: 9,
          });
          expect(first.edges[0]).toMatchObject({ id: "e1", kind: "branch", createdBy: "agent" });
          const second = yield* store.batchMutate({
            id,
            nodes: [{ id: "n1", title: "Revised", linkedTaskId: null }],
            edges: [{ id: "e1", label: "because" }],
          });
          expect(second.nodes[0]).toMatchObject({
            title: "Revised",
            body: "why",
            createdBy: "agent",
            linkedTaskId: null,
          });
          expect(second.edges[0]).toMatchObject({
            sourceId: "n1",
            targetId: "n2",
            label: "because",
          });
          expect(second.markdown).toContain("n1 --[because]--> n2");
          const moved = yield* store.moveNodes({
            id,
            moves: [
              { id: "n1", x: 100, y: 200, width: 320, height: 180 },
              { id: "n2", x: 500, y: 200 },
            ],
          });
          expect(moved.nodes[0]).toMatchObject({ x: 100, y: 200, width: 320, height: 180 });
          expect(moved.revision).toBe(5);
          expect((yield* store.batchMutate({ id, deleteEdgeIds: ["e1"] })).edges).toEqual([]);
          yield* store.delete({ id });
          expect((yield* store.list()).canvases).toEqual([]);
          expect((yield* Effect.flip(store.get({ id }))).reason).toBe("not_found");
        }),
      ),
  );
  it.effect(
    "supports forward batch references, keeps children when groups are deleted and removes attached edges",
    () =>
      run(
        Effect.gen(function* () {
          const store = yield* Store.CanvasStore,
            {
              canvas: { id },
            } = yield* store.create({ title: "Groups" });
          const detail = yield* store.batchMutate({
            id,
            nodes: [
              { id: "n1", title: "Child", parentId: "g1" },
              { id: "g1", kind: "group", title: "Group" },
              { title: "Other" },
              { kind: "group", title: "Auto group" },
            ],
            edges: [
              { sourceId: "g1", targetId: "n1" },
              { sourceId: "n1", targetId: "n2" },
            ],
          });
          expect(detail.nodes.map((n) => n.id)).toEqual(["g1", "g2", "n1", "n2"]);
          const ungrouped = yield* store.batchMutate({ id, deleteNodeIds: ["g1"] });
          expect(ungrouped.nodes.find((n) => n.id === "n1")?.parentId).toBeNull();
          expect(ungrouped.nodes).toHaveLength(3);
          expect(ungrouped.edges).toHaveLength(1);
          const deleted = yield* store.batchMutate({ id, deleteNodeIds: ["n1"] });
          expect(deleted.edges).toEqual([]);
          const added = yield* store.batchMutate({ id, nodes: [{ title: "Later" }] });
          expect(added.nodes.some((n) => n.id === "n3")).toBe(true);
        }),
      ),
  );
  it.effect(
    "rejects missing/cross-canvas endpoints, self-edges and parent cycles with complete rollback",
    () =>
      run(
        Effect.gen(function* () {
          const store = yield* Store.CanvasStore,
            {
              canvas: { id },
            } = yield* store.create({ title: "Validation" });
          yield* store.batchMutate({
            id,
            nodes: [
              { id: "g1", kind: "group", title: "A" },
              { id: "g2", kind: "group", title: "B", parentId: "g1" },
              { id: "n1", title: "Idea" },
            ],
          });
          const {
            canvas: { id: otherId },
          } = yield* store.create({ title: "Other" });
          yield* store.batchMutate({ id: otherId, nodes: [{ id: "foreign", title: "Foreign" }] });
          const before = yield* store.get({ id });
          const invalidBatches: CanvasContract.CanvasBatchMutateInput[] = [
            { id, nodes: [{ id: "g1", parentId: "g2" }] },
            { id, nodes: [{ id: "g1", parentId: "g1" }] },
            { id, nodes: [{ id: "n1", parentId: "n1" }] },
            { id, nodes: [{ id: "g2", parentId: "n1" }] },
            { id, nodes: [{ id: "g1", kind: "note" }] },
            { id, nodes: [{ id: "n1", parentId: "foreign" }] },
            {
              id,
              nodes: [{ title: "Rolled back" }],
              edges: [{ sourceId: "n1", targetId: "foreign" }],
            },
            { id, edges: [{ sourceId: "n1", targetId: "n1" }] },
            { id, edges: [{}] },
            { id, nodes: [{}] },
            {
              id,
              nodes: [
                { id: "same", title: "A" },
                { id: "same", title: "B" },
              ],
            },
          ];
          for (const input of invalidBatches) {
            expect((yield* Effect.flip(store.batchMutate(input))).reason).toBe("invalid_input");
            expect(yield* store.get({ id })).toEqual(before);
          }
          expect(
            (yield* Effect.flip(
              store.moveNodes({
                id,
                moves: [
                  { id: "n1", x: 70, y: 80 },
                  { id: "missing", x: 0, y: 0 },
                ],
              }),
            )).reason,
          ).toBe("not_found");
          expect(yield* store.get({ id })).toEqual(before);
          const next = yield* store.batchMutate({ id, nodes: [{ title: "After rollback" }] });
          expect(next.nodes.some((n) => n.id === "n2")).toBe(true);
        }),
      ),
  );
  it.effect("automatically places varying cards without overlaps and expands nested groups", () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.CanvasStore,
          {
            canvas: { id },
          } = yield* store.create({ title: "Placement" });
        yield* store.batchMutate({
          id,
          nodes: [
            { id: "g1", kind: "group", title: "Outer" },
            { id: "g2", kind: "group", title: "Inner", parentId: "g1" },
          ],
        });
        const detail = yield* store.batchMutate({
          id,
          nodes: Array.from({ length: 12 }, (_, i) => ({
            title: `Idea ${i}`,
            parentId: i < 6 ? "g2" : null,
            width: i % 2 ? 340 : 240,
            height: i % 2 ? 210 : 140,
          })),
        });
        const cards = detail.nodes.filter((n) => n.kind !== "group");
        for (const a of cards)
          for (const b of cards)
            if (a.id !== b.id)
              expect(
                a.x >= b.x + b.width ||
                  b.x >= a.x + a.width ||
                  a.y >= b.y + b.height ||
                  b.y >= a.y + a.height,
              ).toBe(true);
        for (const n of detail.nodes)
          if (n.parentId) {
            const p = detail.nodes.find((p) => p.id === n.parentId)!;
            expect(n.x).toBeGreaterThanOrEqual(p.x + 32);
            expect(n.y).toBeGreaterThanOrEqual(p.y + 64);
            expect(n.x + n.width).toBeLessThanOrEqual(p.x + p.width - 32);
            expect(n.y + n.height).toBeLessThanOrEqual(p.y + p.height - 32);
          }
        const layout = yield* store.batchMutate({ id, autoLayout: true, direction: "TB" });
        expect(layout.revision).toBe(detail.revision + 1);
        expect(layout.nodes).not.toEqual(detail.nodes);
      }),
    ),
  );
  it.effect("validates direct store calls before changing data", () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.CanvasStore;
        expect((yield* Effect.flip(store.create({ title: " " }))).reason).toBe("invalid_input");
        const {
          canvas: { id },
        } = yield* store.create({ title: "Safe" });
        expect(
          (yield* Effect.flip(store.batchMutate({ id, nodes: [{ title: "Bad", x: Infinity }] })))
            .reason,
        ).toBe("invalid_input");
        expect(
          (yield* Effect.flip(store.update({ id, viewport: { x: 0, y: 0, zoom: 0 } }))).reason,
        ).toBe("invalid_input");
        expect((yield* store.list()).revision).toBe(1);
        const untrusted = {
          title: "Legitimate",
          canvasId: 999,
          createdBy: "agent",
          createdAt: "forged",
        };
        const accepted = yield* store.batchMutate({ id, nodes: [untrusted] });
        expect(accepted.nodes[0]).toMatchObject({ canvasId: id, createdBy: "user" });
        expect(accepted.nodes[0]?.createdAt).not.toBe("forged");
      }),
    ),
  );
});
it.effect(
  "reopens canvas.sqlite independently, retains revision and cascades nodes, edges and ID sequences",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem,
        directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-canvas-test-" }),
        filename = `${directory}/canvas.sqlite`;
      const created = yield* Effect.gen(function* () {
        const s = yield* Store.CanvasStore,
          {
            canvas: { id },
          } = yield* s.create({ title: "Durable" });
        return yield* s.batchMutate({
          id,
          nodes: [{ title: "A" }, { title: "B" }],
          edges: [{ sourceId: "n1", targetId: "n2" }],
        });
      }).pipe(Effect.provide(Store.layerFromPath(filename)), Effect.scoped);
      yield* Effect.gen(function* () {
        const s = yield* Store.CanvasStore;
        expect(yield* s.get({ id: created.canvas.id })).toEqual(created);
        yield* s.delete({ id: created.canvas.id });
      }).pipe(Effect.provide(Store.layerFromPath(filename)), Effect.scoped);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        for (const table of ["canvases", "canvas_nodes", "canvas_edges", "canvas_sequences"])
          expect(
            (yield* sql.unsafe<{ count: number }>(`SELECT count(*) AS count FROM ${table}`))[0]
              ?.count,
          ).toBe(0);
        expect(
          (yield* sql<{ revision: number }>`SELECT revision FROM canvas_revision`)[0]?.revision,
        ).toBe(3);
        expect((yield* sql<{ journal_mode: string }>`PRAGMA journal_mode`)[0]?.journal_mode).toBe(
          "wal",
        );
        const tables = yield* sql<{
          name: string;
        }>`SELECT name FROM sqlite_master WHERE type='table'`;
        expect(tables.some((t) => t.name === "tasks" || t.name === "events")).toBe(false);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename, readonly: true })), Effect.scoped);
      expect(yield* fs.exists(`${directory}/statev2.sqlite`)).toBe(false);
      expect(yield* fs.exists(`${directory}/taskboard.sqlite`)).toBe(false);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "migrates legacy canvas_nodes table, claims pending image uploads, persists annotations, and cleans up removed images",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-canvas-img-test-" });
      const filename = `${directory}/canvas.sqlite`;
      const attachmentsDir = `${directory}/attachments`;
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });

      // Seed a legacy v1 schema without 'image' kind or image_json column.
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.unsafe(`CREATE TABLE canvases (
          id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
          viewport_x REAL NOT NULL DEFAULT 0, viewport_y REAL NOT NULL DEFAULT 0, viewport_zoom REAL NOT NULL DEFAULT 1 CHECK(viewport_zoom>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        yield* sql.unsafe(`CREATE TABLE canvas_nodes (
          id TEXT NOT NULL, canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('idea','question','decision','note','group')), title TEXT NOT NULL, body TEXT NOT NULL,
          parent_id TEXT, linked_task_id INTEGER, color TEXT NOT NULL CHECK(color IN ('neutral','blue','green','amber','rose')),
          x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL CHECK(width>0), height REAL NOT NULL CHECK(height>0),
          created_by TEXT NOT NULL CHECK(created_by IN ('user','agent')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(canvas_id,id))`);
        yield* sql.unsafe(`CREATE TABLE canvas_edges (
          id TEXT NOT NULL, canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE, source_id TEXT NOT NULL, target_id TEXT NOT NULL,
          label TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('flow','branch','conflict','ref')), created_by TEXT NOT NULL CHECK(created_by IN ('user','agent')),
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(canvas_id,id), CHECK(source_id<>target_id),
          FOREIGN KEY(canvas_id,source_id) REFERENCES canvas_nodes(canvas_id,id) ON DELETE CASCADE,
          FOREIGN KEY(canvas_id,target_id) REFERENCES canvas_nodes(canvas_id,id) ON DELETE CASCADE)`);
        yield* sql`INSERT INTO canvases (id,title,description,created_at,updated_at) VALUES (1,'Legacy','', '2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`;
        yield* sql`INSERT INTO canvas_nodes (id,canvas_id,kind,title,body,parent_id,linked_task_id,color,x,y,width,height,created_by,created_at,updated_at)
          VALUES ('n1',1,'idea','Existing','',NULL,NULL,'neutral',0,0,240,140,'user','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`;
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename })), Effect.scoped);

      const pendingId = "pending-11111111-1111-4111-8111-111111111111";
      yield* fs.writeFile(`${attachmentsDir}/${pendingId}.png`, new Uint8Array([137, 80, 78, 71]));

      yield* Effect.gen(function* () {
        const store = yield* Store.CanvasStore;
        const before = yield* store.get({ id: 1 });
        expect(before.nodes).toHaveLength(1);
        expect(before.nodes[0]?.image).toBeNull();

        const added = yield* store.batchMutate({
          id: 1,
          nodes: [
            {
              id: "n2",
              kind: "image",
              title: "Homepage screenshot",
              image: {
                attachmentId: pendingId,
                width: 1200,
                height: 800,
                annotations: [
                  { id: "a1", kind: "pin", x: 0.5, y: 0.25, color: "rose", text: "Fix alignment" },
                ],
              },
            },
          ],
        });
        const imgNode = added.nodes.find((n) => n.id === "n2")!;
        expect(imgNode.kind).toBe("image");
        expect(imgNode.image?.attachmentId).toMatch(/^canvas-1-/);
        expect(imgNode.image?.annotations).toHaveLength(1);
        expect(added.markdown).toContain("#1 [pin @ 50%,25%] Fix alignment");
        expect(yield* fs.exists(`${attachmentsDir}/${pendingId}.png`)).toBe(false);
        expect(yield* fs.exists(`${attachmentsDir}/${imgNode.image!.attachmentId}.png`)).toBe(true);

        // Updating annotations preserves the claimed attachment file.
        const updated = yield* store.batchMutate({
          id: 1,
          nodes: [
            {
              id: "n2",
              image: {
                ...imgNode.image!,
                annotations: [
                  ...imgNode.image!.annotations,
                  {
                    id: "a2",
                    kind: "rect",
                    x: 0.1,
                    y: 0.2,
                    width: 0.3,
                    height: 0.4,
                    color: "blue",
                    text: "Hero section",
                  },
                ],
              },
            },
          ],
        });
        expect(updated.nodes.find((n) => n.id === "n2")?.image?.annotations).toHaveLength(2);
        expect(yield* fs.exists(`${attachmentsDir}/${imgNode.image!.attachmentId}.png`)).toBe(true);

        // Reject foreign attachment IDs.
        const foreignErr = yield* Effect.flip(
          store.batchMutate({
            id: 1,
            nodes: [
              {
                kind: "image",
                title: "Stolen",
                image: {
                  attachmentId: "thread-9-22222222-2222-4222-8222-222222222222",
                  width: 100,
                  height: 100,
                  annotations: [],
                },
              },
            ],
          }),
        );
        expect(foreignErr.reason).toBe("invalid_input");

        // Persist inline text-to-target edge anchor, reconcile offsets on text edits, and clear missing annotation refs.
        const anchored = yield* store.batchMutate({
          id: 1,
          nodes: [{ id: "n1", title: "把这个做成翻转" }],
          edges: [
            {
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
            },
          ],
        });
        expect(anchored.edges[0]?.anchor).toMatchObject({
          field: "title",
          start: 1,
          end: 3,
          quote: "这个",
          targetAnnotationId: "a1",
        });

        const shifted = yield* store.batchMutate({
          id: 1,
          nodes: [
            { id: "n1", title: "请把前面的这个做成翻转" },
            {
              id: "n2",
              image: {
                ...imgNode.image!,
                annotations: [],
              },
            },
          ],
        });
        expect(shifted.edges[0]?.anchor).toMatchObject({
          start: 5,
          end: 7,
          quote: "这个",
          targetAnnotationId: null,
        });

        // Deleting the image node removes its attachment file on disk.
        yield* store.batchMutate({ id: 1, deleteNodeIds: ["n2"] });
        expect(yield* fs.exists(`${attachmentsDir}/${imgNode.image!.attachmentId}.png`)).toBe(
          false,
        );
      }).pipe(Effect.provide(Store.layerFromPath(filename, { attachmentsDir })), Effect.scoped);
    }).pipe(Effect.provide(NodeServices.layer)),
);
