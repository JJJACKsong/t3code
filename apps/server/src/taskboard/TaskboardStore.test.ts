import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as Store from "./TaskboardStore.ts";

const run = <A, E>(effect: Effect.Effect<A, E, Store.TaskboardStore>) =>
  effect.pipe(Effect.provide(Store.layerFromPath(":memory:")));
describe("TaskboardStore", () => {
  it.effect("creates, links and unlinks tasks with a canvas", () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        const { task } = yield* store.mutate({ kind: "create", input: { title: "plain" } });
        expect(task.canvasId).toBeNull();
        const linked = yield* store.mutate({
          kind: "create",
          input: { title: "linked", canvasId: 7 },
        });
        expect(linked.task.canvasId).toBe(7);
        for (const canvasId of [8, null]) {
          yield* store.mutate({ kind: "update", input: { id: task.id, canvasId } });
          expect((yield* store.get({ id: task.id })).task.canvasId).toBe(canvasId);
        }
      }),
    ),
  );
  it.effect("persists quick entry, all fields, filters, global counts and event counters", () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        const { task } = yield* store.mutate({
          kind: "create",
          input: {
            title: "@t3code 修复看板",
            projectId: "p",
            description: "search me",
            nextStep: "first",
          },
        });
        expect(task).toMatchObject({
          title: "修复看板",
          repo: "t3code",
          projectId: "p",
          status: "todo",
          relayCount: 0,
          commitCount: 0,
        });
        yield* store.mutate({
          kind: "commit",
          input: {
            id: task.id,
            message: "implemented",
            commitSha: "abc",
            nextStep: "test",
            prUrl: "https://example.com/pr",
          },
        });
        const snapshot = yield* store.list({ q: "SEARCH", repo: "t3code", projectId: "p" });
        expect(snapshot.tasks[0]).toMatchObject({ commitCount: 1, nextStep: "test" });
        expect(snapshot.counts).toEqual({
          todo: 1,
          doing: 0,
          parked: 0,
          done: 0,
          active: 1,
          all: 1,
        });
        expect(snapshot.repos).toEqual(["t3code"]);
        expect(snapshot.revision).toBe(2);
        expect((yield* store.list({ repo: "other" })).tasks).toEqual([]);
        expect((yield* store.get({ id: task.id })).events[1]).toMatchObject({
          commitSha: "abc",
          message: "implemented",
        });
      }),
    ),
  );
  it.effect("rejects stale close dialogs after handoff and completion", () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        const {
          task: { id },
        } = yield* store.mutate({ kind: "create", input: { title: "close" } });
        for (const threadId of ["a", "b"])
          yield* store.mutate({ kind: "claim", input: { id, threadId } });
        const close = (expectedCurrentThreadId: string) =>
          store.mutate({ kind: "close", input: { id, summary: "done", expectedCurrentThreadId } });
        expect((yield* Effect.flip(close("a"))).reason).toBe("invalid_input");
        expect((yield* close("b")).task.status).toBe("done");
        expect((yield* Effect.flip(close("b"))).reason).toBe("invalid_input");
      }),
    ),
  );
  it.effect("deduplicates same-thread claims, adds notes, and records automatic handoffs", () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        const {
          task: { id },
        } = yield* store.mutate({ kind: "create", input: { title: "relay" } });
        yield* store.mutate({
          kind: "claim",
          input: { id, threadId: " a ", threadTitle: "A", envId: "env", actor: "agent" },
        });
        let detail = yield* store.mutate({
          kind: "claim",
          input: { id, threadId: "a", nextStep: "continue" },
        });
        expect(detail.events.map((e) => e.kind)).toEqual(["created", "claim"]);
        expect(detail.task).toMatchObject({
          status: "doing",
          currentThreadTitle: "A",
          nextStep: "continue",
          relayCount: 1,
        });
        yield* store.mutate({ kind: "park", input: { id, reason: "blocked" } });
        detail = yield* store.mutate({
          kind: "claim",
          input: { id, threadId: "a", message: "back" },
        });
        expect(detail.task).toMatchObject({ status: "doing", parkReason: "", relayCount: 1 });
        expect(detail.events.at(-1)?.kind).toBe("note");
        detail = yield* store.mutate({
          kind: "claim",
          input: { id, threadId: "b", threadTitle: "B" },
        });
        expect(detail.events.at(-1)).toMatchObject({
          kind: "handoff",
          threadId: "b",
          threadTitle: "B",
        });
        expect(detail.task.relayCount).toBe(2);
      }),
    ),
  );
  it.effect(
    "allows direct close, preserves closing data on reopen, and applies all state transitions",
    () =>
      run(
        Effect.gen(function* () {
          const store = yield* Store.TaskboardStore;
          const {
            task: { id },
          } = yield* store.mutate({ kind: "create", input: { title: "close" } });
          let detail = yield* store.mutate({
            kind: "close",
            input: { id, summary: "shipped", threadId: "a", commitSha: "abc", prUrl: "pr" },
          });
          expect(detail.task).toMatchObject({
            status: "done",
            closeSummary: "shipped",
            closeCommit: "abc",
            closedThreadId: "a",
            prUrl: "pr",
          });
          expect(detail.task.closedAt).not.toBeNull();
          expect((yield* store.list({})).tasks).toHaveLength(0);
          expect((yield* store.list({ status: "done" })).tasks).toHaveLength(1);
          detail = yield* store.mutate({ kind: "reopen", input: { id, status: "doing" } });
          expect(detail.task).toMatchObject({
            status: "doing",
            closedAt: null,
            closeCommit: "abc",
          });
          yield* store.mutate({
            kind: "update",
            input: { id, status: "parked", parkReason: "waiting" },
          });
          detail = yield* store.mutate({ kind: "update", input: { id, status: "todo" } });
          expect(detail.task.parkReason).toBe("");
          detail = yield* store.mutate({ kind: "update", input: { id, status: "done" } });
          expect(detail.task.closeSummary).toBe("Completed from board");
          detail = yield* store.mutate({ kind: "park", input: { id } });
          expect(detail.task).toMatchObject({ status: "parked", closedAt: null, parkReason: "" });
          detail = yield* store.mutate({
            kind: "note",
            input: { id, message: "context", nextStep: "next", prUrl: "" },
          });
          expect(detail.task).toMatchObject({ nextStep: "next", prUrl: "" });
        }),
      ),
  );
  it.effect(
    "preserves existing prUrl/closeCommit on close when omitted and honors explicit update closeSummary",
    () =>
      run(
        Effect.gen(function* () {
          const store = yield* Store.TaskboardStore;
          const {
            task: { id },
          } = yield* store.mutate({ kind: "create", input: { title: "preserve-pr" } });
          yield* store.mutate({
            kind: "commit",
            input: {
              id,
              message: "opened pr",
              commitSha: "deadbeef",
              prUrl: "https://example.com/pr/42",
            },
          });
          let detail = yield* store.mutate({
            kind: "close",
            input: { id, summary: "merged and verified" },
          });
          expect(detail.task.prUrl).toBe("https://example.com/pr/42");
          yield* store.mutate({ kind: "reopen", input: { id, status: "doing" } });
          detail = yield* store.mutate({
            kind: "close",
            input: { id, summary: "closed with commit", commitSha: "cafebabe" },
          });
          expect(detail.task).toMatchObject({
            prUrl: "https://example.com/pr/42",
            closeCommit: "cafebabe",
          });
          yield* store.mutate({ kind: "reopen", input: { id, status: "doing" } });
          detail = yield* store.mutate({
            kind: "close",
            input: { id, summary: "closed again without commit or pr" },
          });
          expect(detail.task).toMatchObject({
            prUrl: "https://example.com/pr/42",
            closeCommit: "cafebabe",
          });
          yield* store.mutate({ kind: "reopen", input: { id, status: "doing" } });
          detail = yield* store.mutate({
            kind: "close",
            input: { id, summary: "explicit clear", prUrl: "", commitSha: "" },
          });
          expect(detail.task).toMatchObject({ prUrl: "", closeCommit: "" });

          const {
            task: { id: id2 },
          } = yield* store.mutate({ kind: "create", input: { title: "board-done" } });
          const updated = yield* store.mutate({
            kind: "update",
            input: { id: id2, status: "done", closeSummary: "Custom close note" },
          });
          expect(updated.task.closeSummary).toBe("Custom close note");
        }),
      ),
  );
  it.effect(
    "reorders whole target columns transactionally and rejects invalid membership without writes",
    () =>
      run(
        Effect.gen(function* () {
          const store = yield* Store.TaskboardStore;
          const a = (yield* store.mutate({ kind: "create", input: { title: "a" } })).task.id;
          const b = (yield* store.mutate({ kind: "create", input: { title: "b" } })).task.id;
          yield* store.mutate({
            kind: "reorder",
            input: { id: a, status: "todo", orderedIds: [b, a] },
          });
          expect((yield* store.list({})).tasks.map((t) => t.id)).toEqual([b, a]);
          yield* store.mutate({
            kind: "reorder",
            input: { id: a, status: "parked", orderedIds: [a], parkReason: "pause" },
          });
          expect((yield* store.get({ id: a })).task).toMatchObject({
            status: "parked",
            parkReason: "pause",
            sortOrder: 0,
          });
          const before = yield* store.list({ status: "all" });
          expect(
            (yield* Effect.flip(
              store.mutate({
                kind: "reorder",
                input: { id: b, status: "parked", orderedIds: [b, b] },
              }),
            )).reason,
          ).toBe("invalid_input");
          expect(yield* store.list({ status: "all" })).toEqual(before);
          yield* store.mutate({
            kind: "reorder",
            input: { id: b, status: "parked", orderedIds: [b, a] },
          });
          expect(
            (yield* store.list({ status: "parked" })).tasks.map((t) => [t.id, t.sortOrder]),
          ).toEqual([
            [b, 0],
            [a, 10],
          ]);
        }),
      ),
  );
  it.effect("rejects invalid or absent records and cascades events when deleting", () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        expect(
          (yield* Effect.flip(store.mutate({ kind: "create", input: { title: "@repo" } }))).reason,
        ).toBe("invalid_input");
        expect((yield* Effect.flip(store.get({ id: 999 }))).reason).toBe("not_found");
        const {
          task: { id },
        } = yield* store.mutate({ kind: "create", input: { title: "delete" } });
        yield* store.delete({ id });
        expect((yield* store.list({ status: "all" })).counts.all).toBe(0);
        expect((yield* Effect.flip(store.get({ id }))).reason).toBe("not_found");
      }),
    ),
  );
  it.effect(
    "ignores stale bare claims after the same thread already updated nextStep, parked, or closed",
    () =>
      run(
        Effect.gen(function* () {
          const store = yield* Store.TaskboardStore;
          const {
            task: { id },
          } = yield* store.mutate({
            kind: "create",
            input: { title: "race", nextStep: "old step" },
          });
          yield* store.mutate({
            kind: "claim",
            input: { id, threadId: "t-race", actor: "agent", nextStep: "new step" },
          });
          const afterBareClaim = yield* store.mutate({
            kind: "claim",
            input: { id, threadId: "t-race", threadTitle: "Task #1", actor: "user" },
          });
          expect(afterBareClaim.task.nextStep).toBe("new step");
          expect(afterBareClaim.events.map((event) => event.kind)).toEqual(["created", "claim"]);

          yield* store.mutate({
            kind: "park",
            input: { id, threadId: "t-race", actor: "agent", reason: "waiting on review" },
          });
          const afterParkedClaim = yield* store.mutate({
            kind: "claim",
            input: { id, threadId: "t-race", actor: "user" },
          });
          expect(afterParkedClaim.task.status).toBe("parked");
          expect(afterParkedClaim.task.parkReason).toBe("waiting on review");

          yield* store.mutate({
            kind: "close",
            input: { id, threadId: "t-race", actor: "agent", summary: "shipped" },
          });
          const afterClosedClaim = yield* store.mutate({
            kind: "claim",
            input: { id, threadId: "t-race", actor: "user" },
          });
          expect(afterClosedClaim.task.status).toBe("done");
          expect(afterClosedClaim.task.closeSummary).toBe("shipped");

          // Manual drawer park/close/update without threadId must also resist late bare claim(T)
          const {
            task: { id: manualId },
          } = yield* store.mutate({ kind: "create", input: { title: "manual status" } });
          yield* store.mutate({
            kind: "claim",
            input: { id: manualId, threadId: "t-manual", actor: "user" },
          });
          yield* store.mutate({
            kind: "park",
            input: { id: manualId, actor: "user", reason: "paused in drawer" },
          });
          const afterManualPark = yield* store.mutate({
            kind: "claim",
            input: { id: manualId, threadId: "t-manual", actor: "user" },
          });
          expect(afterManualPark.task.status).toBe("parked");
          expect(afterManualPark.task.parkReason).toBe("paused in drawer");

          yield* store.mutate({
            kind: "update",
            input: { id: manualId, status: "todo", actor: "user" },
          });
          const afterManualTodo = yield* store.mutate({
            kind: "claim",
            input: { id: manualId, threadId: "t-manual", actor: "user" },
          });
          expect(afterManualTodo.task.status).toBe("todo");

          yield* store.mutate({
            kind: "close",
            input: { id: manualId, actor: "user", summary: "closed in drawer" },
          });
          const afterManualClose = yield* store.mutate({
            kind: "claim",
            input: { id: manualId, threadId: "t-manual", actor: "user" },
          });
          expect(afterManualClose.task.status).toBe("done");
          expect(afterManualClose.task.closeSummary).toBe("closed in drawer");
        }),
      ),
  );
});

it.effect("migrates legacy tasks without canvas_id on reopen", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-taskboard-migration-" });
    const filename = `${directory}/legacy.sqlite`;
    const created = yield* Effect.gen(function* () {
      const store = yield* Store.TaskboardStore;
      return yield* store.mutate({ kind: "create", input: { title: "legacy" } });
    }).pipe(Effect.provide(Store.layerFromPath(filename)), Effect.scoped);
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`ALTER TABLE tasks DROP COLUMN canvas_id`;
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename })), Effect.scoped);
    yield* Effect.gen(function* () {
      const store = yield* Store.TaskboardStore;
      expect((yield* store.get({ id: created.task.id })).task).toMatchObject({
        title: "legacy",
        canvasId: null,
      });
    }).pipe(Effect.provide(Store.layerFromPath(filename)), Effect.scoped);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "reopens a separate file database, retains revisions, and deletes events by foreign-key cascade",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-taskboard-test-" });
      const filename = `${directory}/taskboard.sqlite`;
      const created = yield* Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        return yield* store.mutate({ kind: "create", input: { title: "durable" } });
      }).pipe(Effect.provide(Store.layerFromPath(filename)), Effect.scoped);
      yield* Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        expect((yield* store.list({})).revision).toBe(1);
        expect((yield* store.get({ id: created.task.id })).events).toHaveLength(1);
        yield* store.delete({ id: created.task.id });
      }).pipe(Effect.provide(Store.layerFromPath(filename)), Effect.scoped);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        expect(
          (yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM task_events`)[0]?.count,
        ).toBe(0);
        expect(
          (yield* sql<{ revision: number }>`SELECT revision FROM taskboard_revision`)[0]?.revision,
        ).toBe(2);
        expect((yield* sql<{ journal_mode: string }>`PRAGMA journal_mode`)[0]?.journal_mode).toBe(
          "wal",
        );
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename, readonly: true })), Effect.scoped);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "manages depends_on/mutual/related links, blocks cycles, stays idempotent, preserves updatedAt/timeline, and cascades on delete",
  () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        const a = (yield* store.mutate({ kind: "create", input: { title: "Task A" } })).task;
        const b = (yield* store.mutate({ kind: "create", input: { title: "Task B" } })).task;
        const c = (yield* store.mutate({ kind: "create", input: { title: "Task C" } })).task;

        // A depends_on B, B depends_on C
        const aDetail = yield* store.mutate({
          kind: "linkAdd",
          input: { id: a.id, targetId: b.id, kind: "depends_on" },
        });
        expect(aDetail.links).toMatchObject([
          { taskId: b.id, kind: "depends_on", direction: "outgoing", status: "todo" },
        ]);
        expect(aDetail.task.linkSummary).toEqual({
          blockedByCount: 1,
          blocksCount: 0,
          mutualCount: 0,
          relatedCount: 0,
          unresolvedBlockerIds: [b.id],
          mutualIds: [],
        });
        expect(aDetail.task.updatedAt).toBe(a.updatedAt);
        expect(aDetail.events).toHaveLength(1);

        yield* store.mutate({
          kind: "linkAdd",
          input: { id: b.id, targetId: c.id, kind: "depends_on" },
        });

        // Cycle C -> A must fail with invalid_input and leave revision unchanged
        const revBeforeCycle = (yield* store.list({ status: "all" })).revision;
        expect(
          (yield* Effect.flip(
            store.mutate({
              kind: "linkAdd",
              input: { id: c.id, targetId: a.id, kind: "depends_on" },
            }),
          )).reason,
        ).toBe("invalid_input");
        // Self-link & missing target
        expect(
          (yield* Effect.flip(
            store.mutate({
              kind: "linkAdd",
              input: { id: a.id, targetId: a.id, kind: "related" },
            }),
          )).reason,
        ).toBe("invalid_input");
        expect(
          (yield* Effect.flip(
            store.mutate({
              kind: "linkAdd",
              input: { id: a.id, targetId: 999, kind: "related" },
            }),
          )).reason,
        ).toBe("not_found");
        expect((yield* store.list({ status: "all" })).revision).toBe(revBeforeCycle);

        // Idempotent duplicate linkAdd does not bump revision
        yield* store.mutate({
          kind: "linkAdd",
          input: { id: a.id, targetId: b.id, kind: "depends_on" },
        });
        expect((yield* store.list({ status: "all" })).revision).toBe(revBeforeCycle);

        // Mutual & related canonicalization (regardless of add/remove endpoint order)
        yield* store.mutate({
          kind: "linkAdd",
          input: { id: c.id, targetId: a.id, kind: "mutual" },
        });
        yield* store.mutate({
          kind: "linkAdd",
          input: { id: c.id, targetId: b.id, kind: "related" },
        });
        const cAfter = yield* store.get({ id: c.id });
        expect(cAfter.task.linkSummary).toEqual({
          blockedByCount: 0,
          blocksCount: 1,
          mutualCount: 1,
          relatedCount: 1,
          unresolvedBlockerIds: [],
          mutualIds: [a.id],
        });
        // Duplicate mutual in reverse order is idempotent and does not bump revision
        const revAfterSymmetric = (yield* store.list({ status: "all" })).revision;
        yield* store.mutate({
          kind: "linkAdd",
          input: { id: a.id, targetId: c.id, kind: "mutual" },
        });
        expect((yield* store.list({ status: "all" })).revision).toBe(revAfterSymmetric);

        // Closing blocker B clears it from A's unresolvedBlockerIds while keeping blockedByCount
        yield* store.mutate({ kind: "close", input: { id: b.id, summary: "done B" } });
        const aAfterBClosed = yield* store.get({ id: a.id });
        expect(aAfterBClosed.task.linkSummary.blockedByCount).toBe(1);
        expect(aAfterBClosed.task.linkSummary.unresolvedBlockerIds).toEqual([]);

        // Removing mutual link from either side works and duplicate remove is idempotent
        yield* store.mutate({
          kind: "linkRemove",
          input: { id: a.id, targetId: c.id, kind: "mutual" },
        });
        const revAfterRemove = (yield* store.list({ status: "all" })).revision;
        yield* store.mutate({
          kind: "linkRemove",
          input: { id: c.id, targetId: a.id, kind: "mutual" },
        });
        expect((yield* store.list({ status: "all" })).revision).toBe(revAfterRemove);

        // Deleting task B cascades its links
        yield* store.delete({ id: b.id });
        const aAfterDeleteB = yield* store.get({ id: a.id });
        expect(aAfterDeleteB.links).toEqual([]);
        expect(aAfterDeleteB.task.linkSummary.blockedByCount).toBe(0);
        const cAfterDeleteB = yield* store.get({ id: c.id });
        expect(cAfterDeleteB.links).toEqual([]);
        expect(cAfterDeleteB.task.linkSummary.relatedCount).toBe(0);
      }),
    ),
);

it.effect(
  "migrates legacy task_events without signal column and paginates activity highlights",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const tmpDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-taskboard-migrate-" });
      const dbPath = `${tmpDir}/taskboard.sqlite`;

      // Seed a legacy schema without `task_events.signal`.
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`;
        yield* sql`INSERT INTO meta (key, value) VALUES ('revision', '1')`;
        yield* sql`
        CREATE TABLE tasks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL,
          repo TEXT NOT NULL DEFAULT '',
          project_id TEXT NOT NULL DEFAULT '',
          park_reason TEXT NOT NULL DEFAULT '',
          next_step TEXT NOT NULL DEFAULT '',
          current_thread_id TEXT NOT NULL DEFAULT '',
          current_thread_title TEXT NOT NULL DEFAULT '',
          close_summary TEXT NOT NULL DEFAULT '',
          pr_url TEXT NOT NULL DEFAULT '',
          close_commit TEXT NOT NULL DEFAULT '',
          closed_thread_id TEXT NOT NULL DEFAULT '',
          sort_order REAL NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          closed_at TEXT
        )
      `;
        yield* sql`
        CREATE TABLE task_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          actor TEXT NOT NULL,
          thread_id TEXT NOT NULL DEFAULT '',
          thread_title TEXT NOT NULL DEFAULT '',
          env_id TEXT NOT NULL DEFAULT '',
          repo TEXT NOT NULL DEFAULT '',
          commit_sha TEXT NOT NULL DEFAULT '',
          pr_url TEXT NOT NULL DEFAULT '',
          message TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        )
      `;
        yield* sql`
        INSERT INTO tasks (title, status, sort_order, created_at, updated_at)
        VALUES ('Legacy task', 'doing', 1, '2026-12-24T01:00:00.000Z', '2026-12-24T01:00:00.000Z')
      `;
        yield* sql`
        INSERT INTO task_events (task_id, kind, actor, message, created_at)
        VALUES (1, 'created', 'user', 'legacy create', '2026-12-24T01:00:00.000Z')
      `;
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));

      // Open migrated store on the copy.
      yield* Effect.gen(function* () {
        const store = yield* Store.TaskboardStore;
        const legacy = yield* store.get({ id: 1 });
        expect(legacy.events[0]?.signal).toBeNull();

        yield* store.mutate({
          kind: "note",
          input: { id: 1, message: "plain note ignored in highlights" },
        });
        yield* store.mutate({
          kind: "note",
          input: { id: 1, message: "shipped to prod", signal: "shipped" },
        });
        yield* store.mutate({
          kind: "note",
          input: { id: 1, message: "need decision", signal: "decision_needed" },
        });

        const page1 = yield* store.activity({ limit: 2, highlightsOnly: true });
        expect(
          page1.items.map((i) => ({ kind: i.kind, signal: i.signal, message: i.message })),
        ).toEqual([
          { kind: "note", signal: "decision_needed", message: "need decision" },
          { kind: "note", signal: "shipped", message: "shipped to prod" },
        ]);
        expect(page1.hasMore).toBe(true);
        expect(page1.nextBeforeId).not.toBeNull();

        const page2 = yield* store.activity({
          limit: 2,
          beforeId: page1.nextBeforeId!,
          highlightsOnly: true,
        });
        expect(page2.items.map((i) => i.kind)).toEqual(["created"]);
        expect(page2.hasMore).toBe(false);

        const allEvents = yield* store.activity({ limit: 10, highlightsOnly: false });
        expect(allEvents.items.length).toBe(4);
      }).pipe(Effect.provide(Store.layerFromPath(dbPath)));

      // Rollback compatibility check: older reader selecting only legacy columns still works cleanly.
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ id: number; kind: string; message: string }>`
        SELECT id, kind, message FROM task_events ORDER BY id ASC
      `;
        expect(rows[0]).toMatchObject({ id: 1, kind: "created", message: "legacy create" });
        expect(rows.length).toBe(4);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("uses covering index events_task_kind for task list event counters", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const dbPath = `${dir}/taskboard-index.sqlite`;

    yield* Effect.gen(function* () {
      const store = yield* Store.TaskboardStore;
      yield* store.mutate({ kind: "create", input: { title: "index check" } });
    }).pipe(Effect.provide(Store.layerFromPath(dbPath)));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plan = yield* sql<{ detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT t.id,
          (SELECT COUNT(*) FROM task_events e WHERE e.task_id=t.id AND e.kind IN ('claim','handoff')),
          (SELECT COUNT(*) FROM task_events e WHERE e.task_id=t.id AND e.kind='commit')
        FROM tasks t
      `;
      const details = plan.map((row) => row.detail);
      expect(
        details.filter((detail) => detail.includes("COVERING INDEX events_task_kind")).length,
      ).toBe(2);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
  }).pipe(Effect.provide(NodeServices.layer)),
);
