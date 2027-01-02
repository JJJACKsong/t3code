import { canonicalJsonDigest } from "@t3tools/contracts/canonicalDigest";
import * as TaskboardContract from "@t3tools/contracts/taskboard";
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
  | { kind: "create"; input: TaskboardContract.TaskboardCreateInput }
  | { kind: "update"; input: TaskboardContract.TaskboardUpdateInput }
  | { kind: "reorder"; input: TaskboardContract.TaskboardReorderInput }
  | { kind: "claim"; input: TaskboardContract.TaskboardClaimInput }
  | { kind: "commit"; input: TaskboardContract.TaskboardCommitInput }
  | { kind: "note"; input: TaskboardContract.TaskboardNoteInput }
  | { kind: "park"; input: TaskboardContract.TaskboardParkInput }
  | { kind: "close"; input: TaskboardContract.TaskboardCloseInput }
  | { kind: "reopen"; input: TaskboardContract.TaskboardReopenInput }
  | { kind: "linkAdd"; input: TaskboardContract.TaskboardLinkMutationInput }
  | { kind: "linkRemove"; input: TaskboardContract.TaskboardLinkMutationInput };
type RawTaskRow = Omit<TaskboardContract.TaskboardTask, "linkSummary">;
export class TaskboardStore extends Context.Service<
  TaskboardStore,
  {
    readonly list: (
      input: TaskboardContract.TaskboardListInput,
    ) => Effect.Effect<TaskboardContract.TaskboardSnapshot, TaskboardContract.TaskboardError>;
    readonly activity: (
      input: TaskboardContract.TaskboardActivityInput,
    ) => Effect.Effect<TaskboardContract.TaskboardActivityPage, TaskboardContract.TaskboardError>;
    readonly get: (
      input: TaskboardContract.TaskboardRef,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly mutate: (
      mutation: Mutation,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly delete: (
      input: TaskboardContract.TaskboardRef,
    ) => Effect.Effect<void, TaskboardContract.TaskboardError>;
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
const detailJson = Schema.fromJsonString(TaskboardContract.TaskboardDetail);
const encodeDetail = Schema.encodeEffect(detailJson);
const decodeDetail = Schema.decodeEffect(detailJson);
const isTaskboardError = Schema.is(TaskboardContract.TaskboardError);
const storageError = (cause: unknown) =>
  isTaskboardError(cause)
    ? cause
    : new TaskboardContract.TaskboardError({ reason: "storage", cause });
// RPC clients need the failure category, not the rejected input or full schema.
const invalidInput = (cause: Schema.SchemaError) =>
  new TaskboardContract.TaskboardError({
    reason: "invalid_input",
    cause: { _tag: cause._tag, issue: cause.issue._tag },
  });
const decodeRef = Schema.decodeEffect(TaskboardContract.TaskboardRef);
const decodeList = Schema.decodeEffect(TaskboardContract.TaskboardListInput);
const decodeActivity = Schema.decodeEffect(TaskboardContract.TaskboardActivityInput);
const summarizeTaskLinks = (
  links: ReadonlyArray<TaskboardContract.TaskboardLinkedTask>,
): TaskboardContract.TaskboardLinkSummary => {
  const unresolvedBlockerIds: number[] = [];
  const mutualIds: number[] = [];
  let blockedByCount = 0;
  let blocksCount = 0;
  let mutualCount = 0;
  let relatedCount = 0;
  for (const link of links) {
    if (link.kind === "depends_on") {
      if (link.direction === "outgoing") {
        blockedByCount += 1;
        if (link.status !== "done") unresolvedBlockerIds.push(link.taskId);
      } else {
        blocksCount += 1;
      }
    } else if (link.kind === "mutual") {
      mutualCount += 1;
      mutualIds.push(link.taskId);
    } else {
      relatedCount += 1;
    }
  }
  unresolvedBlockerIds.sort((a, b) => a - b);
  mutualIds.sort((a, b) => a - b);
  return {
    blockedByCount,
    blocksCount,
    mutualCount,
    relatedCount,
    unresolvedBlockerIds,
    mutualIds,
  };
};
const decodeMutation = Schema.decodeEffect(
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("create"),
      input: TaskboardContract.TaskboardCreateInput,
    }),
    Schema.Struct({
      kind: Schema.Literal("update"),
      input: TaskboardContract.TaskboardUpdateInput,
    }),
    Schema.Struct({
      kind: Schema.Literal("reorder"),
      input: TaskboardContract.TaskboardReorderInput,
    }),
    Schema.Struct({ kind: Schema.Literal("claim"), input: TaskboardContract.TaskboardClaimInput }),
    Schema.Struct({
      kind: Schema.Literal("commit"),
      input: TaskboardContract.TaskboardCommitInput,
    }),
    Schema.Struct({ kind: Schema.Literal("note"), input: TaskboardContract.TaskboardNoteInput }),
    Schema.Struct({ kind: Schema.Literal("park"), input: TaskboardContract.TaskboardParkInput }),
    Schema.Struct({ kind: Schema.Literal("close"), input: TaskboardContract.TaskboardCloseInput }),
    Schema.Struct({
      kind: Schema.Literal("reopen"),
      input: TaskboardContract.TaskboardReopenInput,
    }),
    Schema.Struct({
      kind: Schema.Literal("linkAdd"),
      input: TaskboardContract.TaskboardLinkMutationInput,
    }),
    Schema.Struct({
      kind: Schema.Literal("linkRemove"),
      input: TaskboardContract.TaskboardLinkMutationInput,
    }),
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
    message TEXT NOT NULL DEFAULT '', signal TEXT, created_at TEXT NOT NULL)`);
  const eventColumns = yield* sql<{ name: string }>`PRAGMA table_info(task_events)`;
  if (!eventColumns.some((column) => column.name === "signal")) {
    yield* sql`ALTER TABLE task_events ADD COLUMN signal TEXT`;
  }
  yield* sql`CREATE INDEX IF NOT EXISTS events_task ON task_events(task_id, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS events_task_kind ON task_events(task_id, kind)`;
  yield* sql`CREATE INDEX IF NOT EXISTS events_kind_id ON task_events(kind, id DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS events_signal_id ON task_events(signal, id DESC) WHERE signal IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status, sort_order, id)`;
  yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS task_links (
    from_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    to_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('depends_on','mutual','related')),
    created_at TEXT NOT NULL,
    CHECK(from_id != to_id),
    UNIQUE(from_id, to_id, kind)
  )`);
  yield* sql`CREATE INDEX IF NOT EXISTS task_links_from ON task_links(from_id, kind)`;
  yield* sql`CREATE INDEX IF NOT EXISTS task_links_to ON task_links(to_id, kind)`;
  yield* sql`CREATE TABLE IF NOT EXISTS taskboard_revision (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL)`;
  yield* sql`INSERT OR IGNORE INTO taskboard_revision VALUES (1, 0)`;
  yield* sql`CREATE TABLE IF NOT EXISTS taskboard_receipts (request_id TEXT PRIMARY KEY, digest TEXT NOT NULL, detail TEXT NOT NULL)`;
  const getTaskLinks = Effect.fn("TaskboardStore.getTaskLinks")(function* (id: number) {
    return yield* sql<TaskboardContract.TaskboardLinkedTask>`
      SELECT
        CASE WHEN l.from_id = ${id} THEN l.to_id ELSE l.from_id END AS "taskId",
        l.kind,
        CASE
          WHEN l.kind = 'depends_on' AND l.from_id = ${id} THEN 'outgoing'
          WHEN l.kind = 'depends_on' AND l.to_id = ${id} THEN 'incoming'
          ELSE 'symmetric'
        END AS "direction",
        other.title,
        other.status,
        other.repo,
        l.created_at AS "createdAt"
      FROM task_links l
      JOIN tasks other
        ON other.id = CASE WHEN l.from_id = ${id} THEN l.to_id ELSE l.from_id END
      WHERE l.from_id = ${id} OR l.to_id = ${id}
      ORDER BY
        CASE l.kind WHEN 'depends_on' THEN 0 WHEN 'mutual' THEN 1 ELSE 2 END,
        CASE WHEN l.kind = 'depends_on' AND l.from_id = ${id} THEN 0 ELSE 1 END,
        "taskId" ASC
    `;
  });
  const getTask = Effect.fn("TaskboardStore.getTask")(function* (id: number) {
    const rows = yield* sql.unsafe<RawTaskRow>(`${selectTask} WHERE t.id = ?`, [id]);
    if (!rows[0]) return yield* new TaskboardContract.TaskboardError({ reason: "not_found" });
    return rows[0];
  });
  const get = Effect.fn("TaskboardStore.get")(
    function* (input: TaskboardContract.TaskboardRef) {
      yield* decodeRef(input).pipe(Effect.mapError(invalidInput));
      const rawTask = yield* getTask(input.id);
      const links = yield* getTaskLinks(input.id);
      const task: TaskboardContract.TaskboardTask = {
        ...rawTask,
        linkSummary: summarizeTaskLinks(links),
      };
      const events =
        yield* sql<TaskboardContract.TaskboardEvent>`SELECT id, task_id AS "taskId", kind, actor, thread_id AS "threadId",
      thread_title AS "threadTitle", env_id AS "envId", repo, commit_sha AS "commitSha", pr_url AS "prUrl", message,
      signal, created_at AS "createdAt" FROM task_events WHERE task_id=${input.id} ORDER BY id`;
      const [current] = yield* sql<{
        revision: number;
      }>`SELECT revision FROM taskboard_revision WHERE id=1`;
      return { task, events, links, revision: current?.revision };
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const activity = Effect.fn("TaskboardStore.activity")(
    function* (input: TaskboardContract.TaskboardActivityInput) {
      yield* decodeActivity(input).pipe(Effect.mapError(invalidInput));
      const limit = input.limit ?? 50;
      const highlightsOnly = input.highlightsOnly ?? true;
      const clauses: string[] = [];
      const params: Array<string | number> = [];
      if (highlightsOnly) {
        clauses.push(`(e.kind IN ('created','park','reopen','close') OR e.signal IS NOT NULL)`);
      }
      if (input.beforeId !== undefined) {
        clauses.push("e.id < ?");
        params.push(input.beforeId);
      }
      if (input.sinceIso !== undefined && input.sinceIso.trim().length > 0) {
        clauses.push("e.created_at >= ?");
        params.push(input.sinceIso.trim());
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      params.push(limit + 1);
      const rows = yield* sql.unsafe<TaskboardContract.TaskboardActivityItem>(
        `SELECT e.id, e.task_id AS "taskId", e.kind, e.actor, e.thread_id AS "threadId",
          e.thread_title AS "threadTitle", e.env_id AS "envId", e.repo, e.commit_sha AS "commitSha",
          e.pr_url AS "prUrl", e.message, e.signal, e.created_at AS "createdAt",
          t.title AS "taskTitle", t.status AS "taskStatus"
        FROM task_events e
        JOIN tasks t ON t.id = e.task_id
        ${where}
        ORDER BY e.id DESC
        LIMIT ?`,
        params,
      );
      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      return {
        items,
        nextBeforeId: items.length > 0 ? items.at(-1)!.id : null,
        hasMore,
      };
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const list = Effect.fn("TaskboardStore.list")(
    function* (input: TaskboardContract.TaskboardListInput) {
      yield* decodeList(input).pipe(Effect.mapError(invalidInput));
      const rawTasks = yield* sql.unsafe<RawTaskRow>(`${selectTask} ORDER BY t.sort_order, t.id`);
      const linkRows = yield* sql<{
        fromId: number;
        toId: number;
        kind: TaskboardContract.TaskboardLinkKind;
        toStatus: TaskboardContract.TaskboardStatus;
      }>`SELECT l.from_id AS "fromId", l.to_id AS "toId", l.kind, t_to.status AS "toStatus"
        FROM task_links l
        JOIN tasks t_to ON t_to.id = l.to_id`;
      const summaryBuilders = new Map<
        number,
        {
          blockedByCount: number;
          blocksCount: number;
          mutualCount: number;
          relatedCount: number;
          unresolvedBlockerIds: number[];
          mutualIds: number[];
        }
      >();
      const ensureBuilder = (taskId: number) => {
        let builder = summaryBuilders.get(taskId);
        if (!builder) {
          builder = {
            blockedByCount: 0,
            blocksCount: 0,
            mutualCount: 0,
            relatedCount: 0,
            unresolvedBlockerIds: [],
            mutualIds: [],
          };
          summaryBuilders.set(taskId, builder);
        }
        return builder;
      };
      for (const row of linkRows) {
        if (row.kind === "depends_on") {
          const from = ensureBuilder(row.fromId);
          from.blockedByCount += 1;
          if (row.toStatus !== "done") from.unresolvedBlockerIds.push(row.toId);
          ensureBuilder(row.toId).blocksCount += 1;
        } else if (row.kind === "mutual") {
          const a = ensureBuilder(row.fromId);
          a.mutualCount += 1;
          a.mutualIds.push(row.toId);
          const b = ensureBuilder(row.toId);
          b.mutualCount += 1;
          b.mutualIds.push(row.fromId);
        } else {
          ensureBuilder(row.fromId).relatedCount += 1;
          ensureBuilder(row.toId).relatedCount += 1;
        }
      }
      const tasks: TaskboardContract.TaskboardTask[] = rawTasks.map((raw) => {
        const builder = summaryBuilders.get(raw.id);
        if (!builder) return { ...raw, linkSummary: TaskboardContract.emptyTaskboardLinkSummary() };
        builder.unresolvedBlockerIds.sort((a, b) => a - b);
        builder.mutualIds.sort((a, b) => a - b);
        return { ...raw, linkSummary: builder };
      });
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
  const save = Effect.fn("TaskboardStore.save")(function* (task: RawTaskRow) {
    const entries = Object.entries(taskColumns).filter(([key]) => key !== "id");
    yield* sql.unsafe(
      `UPDATE tasks SET ${entries.map(([, column]) => `${column}=?`).join(",")} WHERE id=?`,
      [...entries.map(([key]) => task[key as keyof typeof taskColumns]), task.id],
    );
  });
  const event = Effect.fn("TaskboardStore.event")(function* (
    taskId: number,
    kind: TaskboardContract.TaskboardEvent["kind"],
    input: TaskboardContract.TaskboardEventContext & {
      repo?: string | undefined;
      commitSha?: string | undefined;
      prUrl?: string | undefined;
      signal?: TaskboardContract.TaskboardEventSignal | null | undefined;
    },
    message: string,
    at: string,
  ) {
    yield* sql`INSERT INTO task_events (task_id, kind, actor, thread_id, thread_title, env_id, repo, commit_sha, pr_url, message, signal, created_at)
      VALUES (${taskId}, ${kind}, ${input.actor ?? "user"}, ${input.threadId ?? ""}, ${input.threadTitle ?? ""}, ${input.envId ?? ""},
      ${input.repo ?? ""}, ${input.commitSha ?? ""}, ${input.prUrl ?? ""}, ${message}, ${input.signal ?? null}, ${at})`;
  });
  const applyUpdate = Effect.fn("TaskboardStore.applyUpdate")(function* (
    task: RawTaskRow,
    input: TaskboardContract.TaskboardUpdateInput,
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
          try: () =>
            TaskboardContract.parseTaskboardQuickEntry(input.title!, input.repo ?? task.repo),
          catch: () => new TaskboardContract.TaskboardError({ reason: "invalid_input" }),
        }),
      );
    if (input.status !== undefined && input.status !== task.status) {
      next.parkReason = input.status === "parked" ? (input.parkReason ?? task.parkReason) : "";
      next.closedAt = input.status === "done" ? at : null;
      if (input.status === "done" && input.closeSummary === undefined) {
        next.closeSummary = "Completed from board";
      }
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
      const decoded = yield* decodeMutation(mutation).pipe(Effect.mapError(invalidInput));
      const key = "clientRequestId" in decoded.input ? decoded.input.clientRequestId : undefined;
      const digest = key ? canonicalJsonDigest(decoded) : "";
      if (key) {
        const [receipt] = yield* sql<{
          digest: string;
          detail: string;
        }>`SELECT digest,detail FROM taskboard_receipts WHERE request_id=${key}`;
        if (receipt) {
          if (receipt.digest !== digest)
            return yield* new TaskboardContract.TaskboardError({ reason: "invalid_input" });
          return yield* decodeDetail(receipt.detail).pipe(Effect.mapError(storageError));
        }
      }
      if ("expectedRevision" in decoded.input && decoded.input.expectedRevision !== undefined) {
        const [current] = yield* sql<{
          revision: number;
        }>`SELECT revision FROM taskboard_revision WHERE id=1`;
        if (current?.revision !== decoded.input.expectedRevision)
          return yield* new TaskboardContract.TaskboardError({ reason: "revision_conflict" });
      }
      const at = DateTime.formatIso(yield* DateTime.now);
      let id: number;
      if (mutation.kind === "linkAdd" || mutation.kind === "linkRemove") {
        const input = mutation.input;
        if (input.id === input.targetId) {
          return yield* new TaskboardContract.TaskboardError({ reason: "invalid_input" });
        }
        yield* getTask(input.id);
        yield* getTask(input.targetId);
        const fromId = input.kind === "depends_on" ? input.id : Math.min(input.id, input.targetId);
        const toId =
          input.kind === "depends_on" ? input.targetId : Math.max(input.id, input.targetId);
        if (mutation.kind === "linkAdd" && input.kind === "depends_on") {
          const cycle = yield* sql<{ hit: number }>`
            WITH RECURSIVE reach(id) AS (
              SELECT ${toId}
              UNION
              SELECT l.to_id
              FROM task_links l
              JOIN reach r ON l.from_id = r.id
              WHERE l.kind = 'depends_on'
            )
            SELECT 1 AS hit FROM reach WHERE id = ${fromId} LIMIT 1
          `;
          if (cycle.length > 0) {
            return yield* new TaskboardContract.TaskboardError({ reason: "invalid_input" });
          }
        }
        const existing = yield* sql<{ hit: number }>`
          SELECT 1 AS hit FROM task_links
          WHERE from_id=${fromId} AND to_id=${toId} AND kind=${input.kind}
          LIMIT 1
        `;
        if (mutation.kind === "linkAdd" && existing.length === 0) {
          yield* sql`INSERT INTO task_links (from_id, to_id, kind, created_at)
            VALUES (${fromId}, ${toId}, ${input.kind}, ${at})`;
          yield* sql`UPDATE taskboard_revision SET revision=revision+1 WHERE id=1`;
        } else if (mutation.kind === "linkRemove" && existing.length > 0) {
          yield* sql`DELETE FROM task_links
            WHERE from_id=${fromId} AND to_id=${toId} AND kind=${input.kind}`;
          yield* sql`UPDATE taskboard_revision SET revision=revision+1 WHERE id=1`;
        }
        return yield* get({ id: input.id });
      }
      if (mutation.kind === "create") {
        const input = mutation.input;
        const parsed = yield* Effect.try({
          try: () => TaskboardContract.parseTaskboardQuickEntry(input.title, input.repo),
          catch: () => new TaskboardContract.TaskboardError({ reason: "invalid_input" }),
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
              return yield* new TaskboardContract.TaskboardError({ reason: "invalid_input" });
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
            const expected = input.expectedCurrentThreadId?.trim();
            if (
              expected &&
              (task.status === "done" ||
                (task.currentThreadId && task.currentThreadId !== expected))
            ) {
              return yield* new TaskboardContract.TaskboardError({ reason: "invalid_input" });
            }
            next.status = "done";
            next.closeSummary = input.summary;
            if (input.prUrl !== undefined) next.prUrl = input.prUrl;
            if (input.commitSha !== undefined) next.closeCommit = input.commitSha;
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
      const detail = yield* get({ id });
      if (key)
        yield* sql`INSERT INTO taskboard_receipts VALUES (${key},${digest},${yield* encodeDetail(detail).pipe(Effect.mapError(storageError))})`;
      return detail;
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const remove = Effect.fn("TaskboardStore.delete")(
    function* (input: TaskboardContract.TaskboardRef) {
      yield* get(input);
      yield* sql`DELETE FROM tasks WHERE id=${input.id}`;
      yield* sql`UPDATE taskboard_revision SET revision=revision+1 WHERE id=1`;
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  return TaskboardStore.of({ list, activity, get, mutate, delete: remove });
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
