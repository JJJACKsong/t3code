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

type Mutation =
  | { kind: "create"; input: C.TaskboardCreateInput }
  | { kind: "update"; input: C.TaskboardUpdateInput }
  | { kind: "reorder"; input: C.TaskboardReorderInput }
  | { kind: "claim"; input: C.TaskboardClaimInput }
  | { kind: "commit"; input: C.TaskboardCommitInput }
  | { kind: "note"; input: C.TaskboardNoteInput }
  | { kind: "park"; input: C.TaskboardParkInput }
  | { kind: "close"; input: C.TaskboardCloseInput }
  | { kind: "reopen"; input: C.TaskboardReopenInput };
export class TaskboardStore extends Context.Service<
  TaskboardStore,
  {
    readonly list: (
      input: C.TaskboardListInput,
    ) => Effect.Effect<C.TaskboardSnapshot, C.TaskboardError>;
    readonly get: (input: C.TaskboardRef) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly mutate: (mutation: Mutation) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly delete: (input: C.TaskboardRef) => Effect.Effect<void, C.TaskboardError>;
  }
>()("t3/taskboard/TaskboardStore") {}

const taskColumns = {
  id: "id",
  title: "title",
  description: "description",
  status: "status",
  repo: "repo",
  projectId: "project_id",
  canvasId: "canvas_id",
  parkReason: "park_reason",
  nextStep: "next_step",
  currentThreadId: "current_thread_id",
  currentThreadTitle: "current_thread_title",
  closeSummary: "close_summary",
  prUrl: "pr_url",
  closeCommit: "close_commit",
  closedThreadId: "closed_thread_id",
  sortOrder: "sort_order",
  createdAt: "created_at",
  updatedAt: "updated_at",
  closedAt: "closed_at",
} as const;
const selectTask = `SELECT ${Object.entries(taskColumns)
  .map(([key, column]) => `t.${column} AS "${key}"`)
  .join(", ")},
  (SELECT COUNT(*) FROM task_events e WHERE e.task_id=t.id AND e.kind IN ('claim','handoff')) AS "relayCount",
  (SELECT COUNT(*) FROM task_events e WHERE e.task_id=t.id AND e.kind='commit') AS "commitCount" FROM tasks t`;
const isTaskboardError = Schema.is(C.TaskboardError);
const storageError = (cause: unknown) =>
  isTaskboardError(cause) ? cause : new C.TaskboardError({ reason: "storage", cause });
const decodeRef = Schema.decodeEffect(C.TaskboardRef);
const decodeList = Schema.decodeEffect(C.TaskboardListInput);
const decodeMutation = Schema.decodeEffect(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("create"), input: C.TaskboardCreateInput }),
    Schema.Struct({ kind: Schema.Literal("update"), input: C.TaskboardUpdateInput }),
    Schema.Struct({ kind: Schema.Literal("reorder"), input: C.TaskboardReorderInput }),
    Schema.Struct({ kind: Schema.Literal("claim"), input: C.TaskboardClaimInput }),
    Schema.Struct({ kind: Schema.Literal("commit"), input: C.TaskboardCommitInput }),
    Schema.Struct({ kind: Schema.Literal("note"), input: C.TaskboardNoteInput }),
    Schema.Struct({ kind: Schema.Literal("park"), input: C.TaskboardParkInput }),
    Schema.Struct({ kind: Schema.Literal("close"), input: C.TaskboardCloseInput }),
    Schema.Struct({ kind: Schema.Literal("reopen"), input: C.TaskboardReopenInput }),
  ]),
);
const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`PRAGMA journal_mode = WAL`;
  yield* sql`PRAGMA foreign_keys = ON`;
  yield* sql`PRAGMA busy_timeout = 5000`;
  yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','doing','parked','done')),
    repo TEXT NOT NULL DEFAULT '', project_id TEXT NOT NULL DEFAULT '', canvas_id INTEGER, park_reason TEXT NOT NULL DEFAULT '', next_step TEXT NOT NULL DEFAULT '',
    current_thread_id TEXT NOT NULL DEFAULT '', current_thread_title TEXT NOT NULL DEFAULT '', close_summary TEXT NOT NULL DEFAULT '',
    pr_url TEXT NOT NULL DEFAULT '', close_commit TEXT NOT NULL DEFAULT '', closed_thread_id TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT)`);
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(tasks)`;
  if (!columns.some((column) => column.name === "canvas_id")) {
    yield* sql`ALTER TABLE tasks ADD COLUMN canvas_id INTEGER`;
  }
  yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS task_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('created','claim','handoff','commit','note','park','reopen','close')),
    actor TEXT NOT NULL CHECK(actor IN ('user','agent')), thread_id TEXT NOT NULL DEFAULT '', thread_title TEXT NOT NULL DEFAULT '',
    env_id TEXT NOT NULL DEFAULT '', repo TEXT NOT NULL DEFAULT '', commit_sha TEXT NOT NULL DEFAULT '', pr_url TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`);
  yield* sql`CREATE INDEX IF NOT EXISTS events_task ON task_events(task_id, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status, sort_order, id)`;
  yield* sql`CREATE TABLE IF NOT EXISTS taskboard_revision (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL)`;
  yield* sql`INSERT OR IGNORE INTO taskboard_revision VALUES (1, 0)`;
  const getTask = Effect.fn("TaskboardStore.getTask")(function* (id: number) {
    const rows = yield* sql.unsafe<C.TaskboardTask>(`${selectTask} WHERE t.id = ?`, [id]);
    if (!rows[0]) return yield* new C.TaskboardError({ reason: "not_found" });
    return rows[0];
  });
  const get = Effect.fn("TaskboardStore.get")(
    function* (input: C.TaskboardRef) {
      yield* decodeRef(input).pipe(
        Effect.mapError(() => new C.TaskboardError({ reason: "invalid_input" })),
      );
      const task = yield* getTask(input.id);
      const events =
        yield* sql<C.TaskboardEvent>`SELECT id, task_id AS "taskId", kind, actor, thread_id AS "threadId",
      thread_title AS "threadTitle", env_id AS "envId", repo, commit_sha AS "commitSha", pr_url AS "prUrl", message,
      created_at AS "createdAt" FROM task_events WHERE task_id=${input.id} ORDER BY id`;
      return { task, events };
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const list = Effect.fn("TaskboardStore.list")(
    function* (input: C.TaskboardListInput) {
      yield* decodeList(input).pipe(
        Effect.mapError(() => new C.TaskboardError({ reason: "invalid_input" })),
      );
      const tasks = yield* sql.unsafe<C.TaskboardTask>(`${selectTask} ORDER BY t.sort_order, t.id`);
      const counts = { todo: 0, doing: 0, parked: 0, done: 0, active: 0, all: tasks.length };
      for (const task of tasks) counts[task.status]++;
      counts.active = counts.all - counts.done;
      const [{ revision } = { revision: 0 }] = yield* sql<{
        revision: number;
      }>`SELECT revision FROM taskboard_revision WHERE id=1`;
      const q = input.q?.toLowerCase();
      return {
        revision,
        counts,
        repos: [...new Set(tasks.map((t) => t.repo).filter(Boolean))].sort(),
        tasks: tasks.filter(
          (t) =>
            (input.status === "all" ||
              (input.status === undefined || input.status === "active"
                ? t.status !== "done"
                : t.status === input.status)) &&
            (input.repo === undefined || t.repo === input.repo) &&
            (input.projectId === undefined || t.projectId === input.projectId) &&
            (!q || `${t.title}\n${t.description}`.toLowerCase().includes(q)),
        ),
      };
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const save = Effect.fn("TaskboardStore.save")(function* (task: C.TaskboardTask) {
    const entries = Object.entries(taskColumns).filter(([key]) => key !== "id");
    yield* sql.unsafe(
      `UPDATE tasks SET ${entries.map(([, column]) => `${column}=?`).join(",")} WHERE id=?`,
      [...entries.map(([key]) => task[key as keyof typeof taskColumns]), task.id],
    );
  });
  const event = Effect.fn("TaskboardStore.event")(function* (
    taskId: number,
    kind: C.TaskboardEvent["kind"],
    input: C.TaskboardEventContext & {
      repo?: string | undefined;
      commitSha?: string | undefined;
      prUrl?: string | undefined;
    },
    message: string,
    at: string,
  ) {
    yield* sql`INSERT INTO task_events (task_id, kind, actor, thread_id, thread_title, env_id, repo, commit_sha, pr_url, message, created_at)
      VALUES (${taskId}, ${kind}, ${input.actor ?? "user"}, ${input.threadId ?? ""}, ${input.threadTitle ?? ""}, ${input.envId ?? ""},
      ${input.repo ?? ""}, ${input.commitSha ?? ""}, ${input.prUrl ?? ""}, ${message}, ${at})`;
  });
  const applyUpdate = Effect.fn("TaskboardStore.applyUpdate")(function* (
    task: C.TaskboardTask,
    input: C.TaskboardUpdateInput,
    at: string,
  ) {
    const next = {
      ...task,
      ...Object.fromEntries(
        Object.entries(input).filter(
          ([key, value]) => Object.hasOwn(taskColumns, key) && value !== undefined,
        ),
      ),
      updatedAt: at,
    };
    if (input.title !== undefined)
      Object.assign(
        next,
        yield* Effect.try({
          try: () => C.parseTaskboardQuickEntry(input.title!, input.repo ?? task.repo),
          catch: () => new C.TaskboardError({ reason: "invalid_input" }),
        }),
      );
    if (input.status !== undefined && input.status !== task.status) {
      next.parkReason = input.status === "parked" ? (input.parkReason ?? task.parkReason) : "";
      next.closedAt = input.status === "done" ? at : null;
      if (input.status === "done") next.closeSummary = "Completed from board";
      yield* event(
        task.id,
        input.status === "done" ? "close" : input.status === "parked" ? "park" : "reopen",
        input,
        input.status === "parked" ? next.parkReason : `Status → ${input.status}`,
        at,
      );
    }
    yield* save(next);
  });
  const mutate = Effect.fn("TaskboardStore.mutate")(
    function* (mutation: Mutation) {
      yield* decodeMutation(mutation).pipe(
        Effect.mapError(() => new C.TaskboardError({ reason: "invalid_input" })),
      );
      const at = DateTime.formatIso(yield* DateTime.now);
      let id: number;
      if (mutation.kind === "create") {
        const input = mutation.input;
        const parsed = yield* Effect.try({
          try: () => C.parseTaskboardQuickEntry(input.title, input.repo),
          catch: () => new C.TaskboardError({ reason: "invalid_input" }),
        });
        const rows = yield* sql<{
          id: number;
        }>`INSERT INTO tasks (title, description, status, repo, project_id, canvas_id, next_step, created_at, updated_at)
        VALUES (${parsed.title}, ${input.description ?? ""}, ${input.status ?? "todo"}, ${parsed.repo}, ${input.projectId ?? ""}, ${input.canvasId ?? null}, ${input.nextStep ?? ""}, ${at}, ${at}) RETURNING id`;
        id = rows[0]!.id;
        yield* event(id, "created", { ...input, repo: parsed.repo }, parsed.title, at);
      } else {
        id = mutation.input.id;
        const task = yield* getTask(id);
        const next = { ...task, updatedAt: at };
        switch (mutation.kind) {
          case "update":
            yield* applyUpdate(task, mutation.input, at);
            break;
          case "reorder": {
            const input = mutation.input;
            const target = yield* sql<{
              id: number;
            }>`SELECT id FROM tasks WHERE status=${input.status} AND id<>${id}`;
            const expected = new Set([...target.map((t) => t.id), id]);
            if (
              expected.size !== input.orderedIds.length ||
              new Set(input.orderedIds).size !== expected.size ||
              input.orderedIds.some((n) => !expected.has(n))
            )
              return yield* new C.TaskboardError({ reason: "invalid_input" });
            yield* applyUpdate(task, { ...input }, at);
            for (const [index, taskId] of input.orderedIds.entries())
              yield* sql`UPDATE tasks SET sort_order=${index * 10}, updated_at=${at} WHERE id=${taskId}`;
            break;
          }
          case "claim": {
            const input = mutation.input;
            const threadId = input.threadId.trim();
            if (!input.message?.trim() && input.nextStep === undefined) {
              if (task.currentThreadId === threadId && task.status !== "doing") break;
              if (task.status === "done" && task.closedThreadId === threadId) break;
              if (task.status === "parked") {
                const [latest] = yield* sql<{ kind: string; thread_id: string }>`
                  SELECT kind, thread_id FROM task_events
                  WHERE task_id=${id} AND kind IN ('park','reopen')
                  ORDER BY id DESC LIMIT 1
                `;
                if (latest?.kind === "park" && latest.thread_id === threadId) break;
              }
            }
            const kind = !task.currentThreadId
              ? "claim"
              : task.currentThreadId !== threadId
                ? "handoff"
                : input.message?.trim()
                  ? "note"
                  : null;
            next.status = "doing";
            next.parkReason = "";
            next.closedAt = null;
            next.currentThreadId = threadId;
            next.currentThreadTitle =
              input.threadTitle ??
              (task.currentThreadId === threadId ? task.currentThreadTitle : "");
            if (input.nextStep !== undefined) next.nextStep = input.nextStep;
            yield* save(next);
            if (kind)
              yield* event(
                id,
                kind,
                { ...input, threadId, threadTitle: next.currentThreadTitle },
                input.message ?? "",
                at,
              );
            break;
          }
          case "commit":
          case "note": {
            const input = mutation.input;
            if (input.nextStep !== undefined) next.nextStep = input.nextStep;
            if (input.prUrl !== undefined) next.prUrl = input.prUrl;
            if (mutation.kind === "commit" && !next.repo && mutation.input.repo !== undefined)
              next.repo = mutation.input.repo;
            yield* save(next);
            yield* event(id, mutation.kind, input, input.message, at);
            break;
          }
          case "park": {
            const input = mutation.input;
            next.status = "parked";
            next.parkReason = input.reason ?? "";
            next.closedAt = null;
            if (input.nextStep !== undefined) next.nextStep = input.nextStep;
            yield* save(next);
            yield* event(id, "park", input, next.parkReason, at);
            break;
          }
          case "close": {
            const input = mutation.input;
            next.status = "done";
            next.closeSummary = input.summary;
            next.prUrl = input.prUrl ?? "";
            next.closeCommit = input.commitSha ?? "";
            next.closedThreadId = input.threadId ?? "";
            next.closedAt = at;
            yield* save(next);
            yield* event(id, "close", input, input.summary, at);
            break;
          }
          case "reopen": {
            const input = mutation.input;
            next.status = input.status ?? "todo";
            next.parkReason = "";
            next.closedAt = null;
            yield* save(next);
            yield* event(id, "reopen", input, `Status → ${next.status}`, at);
            break;
          }
        }
      }
      yield* sql`UPDATE taskboard_revision SET revision=revision+1 WHERE id=1`;
      return yield* get({ id });
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const remove = Effect.fn("TaskboardStore.delete")(
    function* (input: C.TaskboardRef) {
      yield* get(input);
      yield* sql`DELETE FROM tasks WHERE id=${input.id}`;
      yield* sql`UPDATE taskboard_revision SET revision=revision+1 WHERE id=1`;
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  return TaskboardStore.of({ list, get, mutate, delete: remove });
});
export const layerFromPath = (filename: string) =>
  Layer.effect(TaskboardStore, make).pipe(
    Layer.provide(NodeSqliteClient.layer({ filename, writerWorker: filename !== ":memory:" })),
  );
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(config.taskboardDbPath), { recursive: true });
    return layerFromPath(config.taskboardDbPath);
  }),
);
