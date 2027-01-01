import * as OrchestratorMcpContract from "@t3tools/contracts/orchestratorMcp";
import * as TaskboardContract from "@t3tools/contracts/taskboard";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Taskboard from "../../../taskboard/TaskboardService.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpContract.OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    Taskboard.TaskboardService,
    Orchestrator.OrchestratorV2,
    Invocation.McpInvocationContext,
    ThreadManagement.ThreadManagementService,
  ],
};
const environmentId = OrchestratorMcpContract.OrchestratorMcpEnvironmentTarget;
const { targetEnvironmentId: _targetEnvironmentId, ...listFields } =
  TaskboardContract.TaskboardListInput.fields;
const id = { id: TaskboardContract.TaskboardRef.fields.id, environmentId };
const message = TaskboardContract.TaskboardNoteInput.fields.message;
const retry = {
  clientRequestId: TaskboardContract.TaskboardNoteInput.fields.clientRequestId,
  expectedRevision: TaskboardContract.TaskboardNoteInput.fields.expectedRevision,
};
const nextStep = Schema.optional(Schema.String);
const prUrl = Schema.optional(Schema.String);
const commitSha = Schema.optional(Schema.String);
const signal = Schema.optional(Schema.NullOr(TaskboardContract.TaskboardEventSignal));
export const TaskboardToolkit = Toolkit.make(
  Tool.make("taskboard_list", {
    ...shared,
    description: "List local taskboard cards and status counts. Defaults to active tasks.",
    parameters: Schema.Struct({ ...listFields, environmentId }),
    success: TaskboardContract.TaskboardSnapshot,
  }),
  Tool.make("taskboard_show", {
    ...shared,
    description: "Read a task and its relay timeline.",
    parameters: Schema.Struct(id),
    success: TaskboardContract.TaskboardDetail,
  }),
  Tool.make("taskboard_create", {
    ...shared,
    description:
      "Create a task for work that spans sessions. Supports @repo title quick entry. Main sessions only.",
    parameters: Schema.Struct({
      environmentId,
      clientRequestId: retry.clientRequestId,
      title: TaskboardContract.TaskboardCreateInput.fields.title,
      description: Schema.optional(Schema.String),
      repo: Schema.optional(Schema.String),
      projectId: Schema.optional(Schema.String),
      canvasId: TaskboardContract.TaskboardCreateInput.fields.canvasId,
      status: TaskboardContract.TaskboardCreateInput.fields.status,
      nextStep,
    }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("taskboard_claim", {
    ...shared,
    description:
      "Claim a task as this main session. A new session records a handoff; repeated claims are idempotent unless a message is supplied.",
    parameters: Schema.Struct({ ...id, message: Schema.optional(Schema.String), nextStep }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("taskboard_commit", {
    ...shared,
    description: "Record a completed step or commit on a task. Main sessions only.",
    parameters: Schema.Struct({
      ...id,
      message,
      nextStep,
      prUrl,
      commitSha,
      repo: Schema.optional(Schema.String),
    }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("taskboard_note", {
    ...shared,
    description:
      "Append a task note and optionally update its next step or PR. Main sessions only.",
    parameters: Schema.Struct({ ...id, ...retry, message, nextStep, prUrl, signal }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("taskboard_park", {
    ...shared,
    description: "Park a task with a reason and next step. Main sessions only.",
    parameters: Schema.Struct({ ...id, reason: Schema.optional(Schema.String), nextStep, signal }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("taskboard_close", {
    ...shared,
    description:
      "Close a task with a summary, optional PR and commit. Records this session automatically. Main sessions only.",
    parameters: Schema.Struct({
      ...id,
      ...retry,
      summary: TaskboardContract.TaskboardCloseInput.fields.summary,
      prUrl,
      commitSha,
      signal,
    }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("taskboard_reopen", {
    ...shared,
    description: "Reopen a task as todo or doing. Main sessions only.",
    parameters: Schema.Struct({
      ...id,
      status: TaskboardContract.TaskboardReopenInput.fields.status,
    }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("taskboard_link_add", {
    ...shared,
    description:
      "Link two tasks with a relationship (depends_on, mutual, or related). Main sessions only.",
    parameters: Schema.Struct({
      ...id,
      targetId: TaskboardContract.TaskboardLinkMutationInput.fields.targetId,
      kind: TaskboardContract.TaskboardLinkKind,
    }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
  Tool.make("taskboard_link_remove", {
    ...shared,
    description: "Remove a link between two tasks. Main sessions only.",
    parameters: Schema.Struct({
      ...id,
      targetId: TaskboardContract.TaskboardLinkMutationInput.fields.targetId,
      kind: TaskboardContract.TaskboardLinkKind,
    }),
    success: TaskboardContract.TaskboardDetail,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromSubagents),
);
