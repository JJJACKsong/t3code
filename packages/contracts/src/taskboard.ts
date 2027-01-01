import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { EnvironmentId, ThreadId, NodeId, RunId } from "./baseSchemas.ts";
import { EnvironmentAuthorizationError } from "./auth.ts";

export const TaskboardStatus = Schema.Literals(["todo", "doing", "parked", "done"]);
export type TaskboardStatus = typeof TaskboardStatus.Type;
export const TaskboardActiveStatus = Schema.Literals(["todo", "doing", "parked"]);
export const TaskboardId = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const RequiredText = Schema.String.check(Schema.isPattern(/\S/));
export const TaskboardEventKind = Schema.Literals([
  "created",
  "claim",
  "handoff",
  "commit",
  "note",
  "park",
  "reopen",
  "close",
]);
export const TaskboardEventSignal = Schema.Literals(["shipped", "issue", "decision_needed"]);
export type TaskboardEventSignal = typeof TaskboardEventSignal.Type;
export const TaskboardActor = Schema.Literals(["user", "agent"]);
export const TaskboardLinkKind = Schema.Literals(["depends_on", "mutual", "related"]);
export type TaskboardLinkKind = typeof TaskboardLinkKind.Type;
export const TaskboardLinkDirection = Schema.Literals(["outgoing", "incoming", "symmetric"]);
export type TaskboardLinkDirection = typeof TaskboardLinkDirection.Type;
export const TaskboardLinkSummary = Schema.Struct({
  blockedByCount: Schema.Number,
  blocksCount: Schema.Number,
  mutualCount: Schema.Number,
  relatedCount: Schema.Number,
  unresolvedBlockerIds: Schema.Array(TaskboardId),
  mutualIds: Schema.Array(TaskboardId),
});
export type TaskboardLinkSummary = typeof TaskboardLinkSummary.Type;
export const emptyTaskboardLinkSummary = (): TaskboardLinkSummary => ({
  blockedByCount: 0,
  blocksCount: 0,
  mutualCount: 0,
  relatedCount: 0,
  unresolvedBlockerIds: [],
  mutualIds: [],
});
export const TaskboardLinkedTask = Schema.Struct({
  taskId: TaskboardId,
  kind: TaskboardLinkKind,
  direction: TaskboardLinkDirection,
  title: Schema.String,
  status: TaskboardStatus,
  repo: Schema.String,
  createdAt: Schema.String,
});
export type TaskboardLinkedTask = typeof TaskboardLinkedTask.Type;
export const TaskboardTask = Schema.Struct({
  id: TaskboardId,
  title: Schema.String,
  description: Schema.String,
  status: TaskboardStatus,
  repo: Schema.String,
  projectId: Schema.String,
  // Older hosts omit the link. Keep patch inputs optional so omission never clears a link.
  canvasId: Schema.NullOr(TaskboardId).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  parkReason: Schema.String,
  nextStep: Schema.String,
  currentThreadId: Schema.String,
  currentThreadTitle: Schema.String,
  closeSummary: Schema.String,
  prUrl: Schema.String,
  closeCommit: Schema.String,
  closedThreadId: Schema.String,
  sortOrder: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  closedAt: Schema.NullOr(Schema.String),
  relayCount: Schema.Number,
  commitCount: Schema.Number,
  linkSummary: TaskboardLinkSummary.pipe(
    Schema.withDecodingDefaultKey(Effect.sync(emptyTaskboardLinkSummary)),
  ),
});
export type TaskboardTask = typeof TaskboardTask.Type;
export const TaskboardEvent = Schema.Struct({
  id: TaskboardId,
  taskId: TaskboardId,
  kind: TaskboardEventKind,
  actor: TaskboardActor,
  threadId: Schema.String,
  threadTitle: Schema.String,
  envId: Schema.String,
  repo: Schema.String,
  commitSha: Schema.String,
  prUrl: Schema.String,
  message: Schema.String,
  // Optional structured highlight for global activity feeds; absent on older records/hosts.
  signal: Schema.NullOr(TaskboardEventSignal).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  createdAt: Schema.String,
});
export type TaskboardEvent = typeof TaskboardEvent.Type;
export const TaskboardActivityItem = Schema.Struct({
  ...TaskboardEvent.fields,
  taskTitle: Schema.String,
  taskStatus: TaskboardStatus,
});
export type TaskboardActivityItem = typeof TaskboardActivityItem.Type;
export const TaskboardActivityInput = Schema.Struct({
  targetEnvironmentId: Schema.optional(EnvironmentId),
  limit: Schema.optional(
    Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(200)),
  ),
  beforeId: Schema.optional(TaskboardId),
  sinceIso: Schema.optional(Schema.String),
  highlightsOnly: Schema.optional(Schema.Boolean),
});
export type TaskboardActivityInput = typeof TaskboardActivityInput.Type;
export const TaskboardActivityPage = Schema.Struct({
  items: Schema.Array(TaskboardActivityItem),
  nextBeforeId: Schema.NullOr(TaskboardId),
  hasMore: Schema.Boolean,
});
export type TaskboardActivityPage = typeof TaskboardActivityPage.Type;
export const TaskboardSnapshot = Schema.Struct({
  tasks: Schema.Array(TaskboardTask),
  revision: Schema.Number,
  counts: Schema.Struct({
    todo: Schema.Number,
    doing: Schema.Number,
    parked: Schema.Number,
    done: Schema.Number,
    active: Schema.Number,
    all: Schema.Number,
  }),
  repos: Schema.Array(Schema.String),
});
export type TaskboardSnapshot = typeof TaskboardSnapshot.Type;
/** Last observations from the owning thread, never instructions for a new agent. */
export const TaskboardRemoteWork = Schema.Struct({
  startedAt: Schema.optional(Schema.String),
  completedAt: Schema.optional(Schema.String),
  stoppedThere: Schema.optional(Schema.Boolean),
  pendingRequests: Schema.optional(
    Schema.Array(
      Schema.Struct({
        kind: Schema.Literals(["approval", "user_input"]),
        requestId: Schema.String,
      }),
    ),
  ),
  id: NodeId,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  runId: Schema.optional(RunId),
  label: Schema.String,
  status: Schema.Literals([
    "pending",
    "running",
    "waiting",
    "completed",
    "failed",
    "cancelled",
    "interrupted",
    "idle",
  ]),
  summary: Schema.String,
  updatedAt: Schema.String,
});
export type TaskboardRemoteWork = typeof TaskboardRemoteWork.Type;
export const TaskboardDetail = Schema.Struct({
  revision: Schema.optional(Schema.Number),
  /** In flight first, then newest start first across current and former Directors. */
  remoteWork: Schema.optional(Schema.Array(TaskboardRemoteWork)),
  task: TaskboardTask,
  events: Schema.Array(TaskboardEvent),
  links: Schema.Array(TaskboardLinkedTask).pipe(
    Schema.withDecodingDefaultKey(Effect.sync(() => [])),
  ),
});
export type TaskboardDetail = typeof TaskboardDetail.Type;
export const TaskboardListInput = Schema.Struct({
  targetEnvironmentId: Schema.optional(EnvironmentId),
  status: Schema.optional(Schema.Literals(["active", "all", "todo", "doing", "parked", "done"])),
  repo: Schema.optional(Schema.String),
  q: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.String),
});
export type TaskboardListInput = typeof TaskboardListInput.Type;
export const TaskboardRef = Schema.Struct({
  id: TaskboardId,
  targetEnvironmentId: Schema.optional(EnvironmentId),
});
export type TaskboardRef = typeof TaskboardRef.Type;
export const TaskboardEventContext = Schema.Struct({
  actor: Schema.optional(TaskboardActor),
  threadId: Schema.optional(Schema.String),
  threadTitle: Schema.optional(Schema.String),
  envId: Schema.optional(Schema.String),
});
export type TaskboardEventContext = typeof TaskboardEventContext.Type;
export const TaskboardCreateInput = Schema.Struct({
  clientRequestId: Schema.optional(RequiredText),
  targetEnvironmentId: Schema.optional(EnvironmentId),
  ...TaskboardEventContext.fields,
  title: RequiredText,
  description: Schema.optional(Schema.String),
  repo: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.String),
  canvasId: Schema.optional(Schema.NullOr(TaskboardId)),
  nextStep: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Literals(["todo", "doing"])),
});
export type TaskboardCreateInput = typeof TaskboardCreateInput.Type;
export const TaskboardUpdateInput = Schema.Struct({
  clientRequestId: Schema.optional(RequiredText),
  expectedRevision: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  ...TaskboardRef.fields,
  ...TaskboardEventContext.fields,
  title: Schema.optional(RequiredText),
  description: Schema.optional(Schema.String),
  repo: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.String),
  canvasId: Schema.optional(Schema.NullOr(TaskboardId)),
  parkReason: Schema.optional(Schema.String),
  nextStep: Schema.optional(Schema.String),
  closeSummary: Schema.optional(Schema.String),
  prUrl: Schema.optional(Schema.String),
  closeCommit: Schema.optional(Schema.String),
  closedThreadId: Schema.optional(Schema.String),
  status: Schema.optional(TaskboardStatus),
});
export type TaskboardUpdateInput = typeof TaskboardUpdateInput.Type;
export const TaskboardReorderInput = Schema.Struct({
  ...TaskboardRef.fields,
  ...TaskboardEventContext.fields,
  status: TaskboardActiveStatus,
  orderedIds: Schema.Array(TaskboardId),
  parkReason: Schema.optional(Schema.String),
});
export type TaskboardReorderInput = typeof TaskboardReorderInput.Type;
export const TaskboardClaimInput = Schema.Struct({
  ...TaskboardRef.fields,
  ...TaskboardEventContext.fields,
  threadId: RequiredText,
  message: Schema.optional(Schema.String),
  nextStep: Schema.optional(Schema.String),
});
export type TaskboardClaimInput = typeof TaskboardClaimInput.Type;
export const TaskboardNoteInput = Schema.Struct({
  clientRequestId: Schema.optional(RequiredText),
  expectedRevision: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  ...TaskboardRef.fields,
  ...TaskboardEventContext.fields,
  message: RequiredText,
  nextStep: Schema.optional(Schema.String),
  prUrl: Schema.optional(Schema.String),
  signal: Schema.optional(Schema.NullOr(TaskboardEventSignal)),
});
export type TaskboardNoteInput = typeof TaskboardNoteInput.Type;
export const TaskboardCommitInput = Schema.Struct({
  ...TaskboardNoteInput.fields,
  commitSha: Schema.optional(Schema.String),
  repo: Schema.optional(Schema.String),
});
export type TaskboardCommitInput = typeof TaskboardCommitInput.Type;
export const TaskboardParkInput = Schema.Struct({
  ...TaskboardRef.fields,
  ...TaskboardEventContext.fields,
  reason: Schema.optional(Schema.String),
  nextStep: Schema.optional(Schema.String),
  signal: Schema.optional(Schema.NullOr(TaskboardEventSignal)),
});
export type TaskboardParkInput = typeof TaskboardParkInput.Type;
export const TaskboardCloseInput = Schema.Struct({
  clientRequestId: Schema.optional(RequiredText),
  expectedRevision: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  ...TaskboardRef.fields,
  ...TaskboardEventContext.fields,
  summary: RequiredText,
  prUrl: Schema.optional(Schema.String),
  commitSha: Schema.optional(Schema.String),
  expectedCurrentThreadId: Schema.optional(Schema.String),
  signal: Schema.optional(Schema.NullOr(TaskboardEventSignal)),
});
export type TaskboardCloseInput = typeof TaskboardCloseInput.Type;
export const TaskboardReopenInput = Schema.Struct({
  ...TaskboardRef.fields,
  ...TaskboardEventContext.fields,
  status: Schema.optional(Schema.Literals(["todo", "doing"])),
});
export type TaskboardReopenInput = typeof TaskboardReopenInput.Type;
export const TaskboardLinkMutationInput = Schema.Struct({
  ...TaskboardRef.fields,
  targetId: TaskboardId,
  kind: TaskboardLinkKind,
});
export type TaskboardLinkMutationInput = typeof TaskboardLinkMutationInput.Type;
export class TaskboardError extends Schema.TaggedError<TaskboardError>()("TaskboardError", {
  reason: Schema.Literals([
    "not_found",
    "invalid_input",
    "revision_conflict",
    "storage",
    "forbidden",
    "unsupported_remote_operation",
    "unreachable",
  ]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    if (this.reason === "revision_conflict")
      return "Taskboard revision conflict. Refresh before retrying.";
    if (this.reason === "forbidden") return "Taskboard access denied.";
    if (this.reason === "unsupported_remote_operation")
      return "This taskboard operation is only available locally.";
    if (this.reason === "unreachable") return "The linked taskboard could not be reached.";
    return this.reason === "not_found"
      ? "Task not found."
      : this.reason === "invalid_input"
        ? "Invalid taskboard input."
        : "Taskboard storage failed.";
  }
}
export function parseTaskboardQuickEntry(
  title: string,
  repo = "",
): { title: string; repo: string } {
  const match = /^@([^\s]+)(?:\s+(.*))?$/s.exec(title.trim());
  const parsed = {
    title: (match ? (match[2] ?? "") : title).trim(),
    repo: repo || match?.[1] || "",
  };
  if (!parsed.title) throw new TaskboardError({ reason: "invalid_input" });
  return parsed;
}
const error = Schema.Union([TaskboardError, EnvironmentAuthorizationError]);
export const taskboardRpcs = [
  Rpc.make("taskboard.subscribe", {
    payload: Schema.Struct({}),
    success: TaskboardSnapshot,
    error,
    stream: true,
  }),
  Rpc.make("taskboard.list", { payload: TaskboardListInput, success: TaskboardSnapshot, error }),
  Rpc.make("taskboard.activity", {
    payload: TaskboardActivityInput,
    success: TaskboardActivityPage,
    error,
  }),
  Rpc.make("taskboard.get", { payload: TaskboardRef, success: TaskboardDetail, error }),
  Rpc.make("taskboard.create", { payload: TaskboardCreateInput, success: TaskboardDetail, error }),
  Rpc.make("taskboard.update", { payload: TaskboardUpdateInput, success: TaskboardDetail, error }),
  Rpc.make("taskboard.reorder", {
    payload: TaskboardReorderInput,
    success: TaskboardDetail,
    error,
  }),
  Rpc.make("taskboard.claim", { payload: TaskboardClaimInput, success: TaskboardDetail, error }),
  Rpc.make("taskboard.commit", { payload: TaskboardCommitInput, success: TaskboardDetail, error }),
  Rpc.make("taskboard.note", { payload: TaskboardNoteInput, success: TaskboardDetail, error }),
  Rpc.make("taskboard.park", { payload: TaskboardParkInput, success: TaskboardDetail, error }),
  Rpc.make("taskboard.close", { payload: TaskboardCloseInput, success: TaskboardDetail, error }),
  Rpc.make("taskboard.reopen", { payload: TaskboardReopenInput, success: TaskboardDetail, error }),
  Rpc.make("taskboard.delete", { payload: TaskboardRef, success: Schema.Void, error }),
  Rpc.make("taskboard.linkAdd", {
    payload: TaskboardLinkMutationInput,
    success: TaskboardDetail,
    error,
  }),
  Rpc.make("taskboard.linkRemove", {
    payload: TaskboardLinkMutationInput,
    success: TaskboardDetail,
    error,
  }),
] as const;
