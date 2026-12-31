import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { TaskboardId } from "@t3tools/contracts/taskboard";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  ProjectRoomArtifactRef,
  ProjectRoomSeatActivity,
  RoomAgentWakeMode,
  RoomContextPolicy,
  RoomEnvironmentStatus,
  RoomFeedLeadMode,
  RoomHandle,
  RoomId,
  RoomPreset,
  RoomRunStatus,
  RoomSeatId,
  RoomSeatRole,
  RoomVisibility,
  RoomWakePolicy,
  RoomWorkspaceMode,
  SeatHandoffCard,
  SeatHandoffCardInput,
} from "@t3tools/contracts/room";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const baseDeps = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
];

const RoomSeatSpec = Schema.Struct({
  handle: RoomHandle,
  name: Schema.optional(Schema.String),
  responsibility: Schema.optional(Schema.String),
  environmentId: Schema.optional(EnvironmentId),
  targetProjectId: Schema.optional(ProjectId),
  workspaceMode: Schema.optional(RoomWorkspaceMode),
  writeScopePath: Schema.optional(Schema.NullOr(Schema.String)),
  modelSelection: Schema.optional(ModelSelection),
  threadId: Schema.optional(ThreadId),
  initialPrompt: Schema.optional(TrimmedNonEmptyString),
});

const RoomManageTool = Tool.make("t3_room_manage", {
  description:
    "Create, inspect, configure, pause/resume, stop, or archive a project room, and add/update/remove top-level seats across repos (read_only, local, or worktree).",
  parameters: Schema.Struct({
    leadThreadId: Schema.optional(ThreadId),
    title: Schema.optional(TrimmedNonEmptyString),
    whiteboard: Schema.optional(Schema.String),
    rules: Schema.optional(Schema.String),
    preset: Schema.optional(RoomPreset),
    wakePolicy: Schema.optional(RoomWakePolicy),
    hopBudgetPerHumanTurn: Schema.optional(NonNegativeInt),
    leadLetCook: Schema.optional(Schema.Boolean),
    contextPolicy: Schema.optional(Schema.NullOr(RoomContextPolicy)),
    paused: Schema.optional(Schema.Boolean),
    pauseReason: Schema.optional(Schema.NullOr(Schema.String)),
    addSeats: Schema.optional(Schema.Array(RoomSeatSpec)),
    updateSeat: Schema.optional(
      Schema.Struct({
        handle: RoomHandle,
        name: Schema.optional(Schema.String),
        responsibility: Schema.optional(Schema.String),
        writeScopePath: Schema.optional(Schema.NullOr(Schema.String)),
        letCook: Schema.optional(Schema.Boolean),
        contextPolicy: Schema.optional(Schema.NullOr(RoomContextPolicy)),
        handoffCard: Schema.optional(Schema.NullOr(SeatHandoffCardInput)),
      }),
    ),
    removeHandle: Schema.optional(RoomHandle),
    stopRoom: Schema.optional(Schema.Boolean),
    archived: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    roomId: RoomId,
    title: Schema.String,
    archived: Schema.Boolean,
    paused: Schema.Boolean,
    pauseReason: Schema.NullOr(Schema.String),
    directoryVersion: PositiveInt,
    wakePolicy: RoomWakePolicy,
    hopBudgetPerHumanTurn: NonNegativeInt,
    seats: Schema.Array(
      Schema.Struct({
        seatId: RoomSeatId,
        handle: Schema.String,
        name: Schema.String,
        responsibility: Schema.String,
        role: RoomSeatRole,
        environmentId: EnvironmentId,
        projectTitle: Schema.String,
        environmentLabel: Schema.optional(Schema.String),
        environmentStatus: Schema.optional(RoomEnvironmentStatus),
        targetProjectId: ProjectId,
        workspaceMode: RoomWorkspaceMode,
        threadId: Schema.String,
        link: Schema.String,
        letCook: Schema.Boolean,
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Manage a project room")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const RoomReadTool = Tool.make("t3_room_read", {
  description:
    "Read seats and recent entries. Use brief for a dispatch directory without chat or whiteboard. Match environmentId and targetProjectId together; the lead also gets current task references.",
  parameters: Schema.Struct({
    brief: Schema.optional(Schema.Boolean),
    afterSeq: Schema.optional(NonNegativeInt),
    limit: Schema.optional(PositiveInt),
  }),
  success: Schema.Struct({
    roomId: RoomId,
    title: Schema.String,
    yourHandle: Schema.String,
    directorWork: Schema.optional(Schema.String),
    directoryVersion: PositiveInt,
    ownerLastReadSeq: NonNegativeInt,
    wakePolicy: RoomWakePolicy,
    hopBudget: Schema.Struct({
      limit: NonNegativeInt,
      used: NonNegativeInt,
      remaining: NonNegativeInt,
    }),
    lastBlockReason: Schema.NullOr(Schema.String),
    handoffCard: Schema.NullOr(SeatHandoffCard),
    whiteboard: Schema.String,
    seats: Schema.Array(
      Schema.Struct({
        handle: Schema.String,
        name: Schema.String,
        role: RoomSeatRole,
        environmentId: EnvironmentId,
        projectTitle: Schema.String,
        environmentLabel: Schema.optional(Schema.String),
        environmentStatus: Schema.optional(RoomEnvironmentStatus),
        responsibility: Schema.String,
        targetProjectId: ProjectId,
        workspaceMode: RoomWorkspaceMode,
        state: Schema.String,
        pendingRequestCount: NonNegativeInt,
        threadId: Schema.String,
        letCook: Schema.Boolean,
        unreadCount: NonNegativeInt,
      }),
    ),
    entries: Schema.Array(
      Schema.Struct({
        seq: PositiveInt,
        kind: Schema.String,
        fromHandle: Schema.String,
        toHandles: Schema.Array(Schema.String),
        visibility: RoomVisibility,
        text: Schema.String,
        createdAt: Schema.String,
      }),
    ),
    latestSeq: NonNegativeInt,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Read project room")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomPostTool = Tool.make("t3_room_post", {
  description: "Post to room ledger. Default wake='none' stays silent.",
  parameters: Schema.Struct({
    text: TrimmedNonEmptyString,
    toHandles: Schema.optional(Schema.Array(RoomHandle)),
    visibility: Schema.optional(RoomVisibility),
    wake: Schema.optional(RoomAgentWakeMode),
    sourceRunId: Schema.optional(Schema.NullOr(RunId)),
    artifactRefs: Schema.optional(Schema.Array(ProjectRoomArtifactRef)),
  }),
  success: Schema.Struct({
    seq: PositiveInt,
    wokenHandles: Schema.Array(Schema.String),
    proposedHandles: Schema.Array(Schema.String),
    policyNote: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Post to project room")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomFeedLeadTool = Tool.make("t3_room_feed_lead", {
  description: "Pin or queue findings for the room lead without interrupting letCook.",
  parameters: Schema.Struct({
    summary: TrimmedNonEmptyString,
    mode: RoomFeedLeadMode,
    pinToWhiteboard: Schema.optional(Schema.Boolean),
    sourceRunId: Schema.optional(Schema.NullOr(RunId)),
    artifactRefs: Schema.optional(Schema.Array(ProjectRoomArtifactRef)),
  }),
  success: Schema.Struct({
    seq: PositiveInt,
    appliedMode: RoomFeedLeadMode,
    wokenHandles: Schema.Array(Schema.String),
    proposedHandles: Schema.Array(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Brief room lead")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomSendSeatTool = Tool.make("t3_room_send_seat", {
  description:
    "Send to one unlocked seat. Lead: use assignment for a private brief on a claimed doing card. Put only the goal, scope and references in text. Use delegate_task for tracked remote execution.",
  parameters: Schema.Struct({
    targetHandle: RoomHandle,
    assignment: Schema.optional(
      Schema.Struct({
        taskboardTaskId: TaskboardId,
        taskboardRevision: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
        acceptance: TrimmedNonEmptyString.check(Schema.isMaxLength(400)),
      }),
    ),
    text: TrimmedNonEmptyString,
    visibility: Schema.optional(RoomVisibility),
    deliveryMode: Schema.optional(Schema.Literals(["queue", "auto"])),
  }),
  success: Schema.Struct({
    seq: PositiveInt,
    targetHandle: Schema.String,
    targetEnvironmentId: EnvironmentId,
    targetThreadId: Schema.String,
    woken: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Message room seat")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomHandoffSeatTool = Tool.make("t3_room_handoff_seat", {
  description:
    "Reset one non-lead room seat with freshContext (handoff card or clean mode). Lead only; self-handoff is forbidden.",
  parameters: Schema.Struct({
    targetHandle: RoomHandle,
    note: Schema.optional(Schema.String),
    contextMode: Schema.optional(Schema.Literals(["handoff", "clean"])),
    handoffCard: Schema.optional(SeatHandoffCardInput),
    artifactRefs: Schema.optional(Schema.Array(ProjectRoomArtifactRef)),
  }),
  success: Schema.Struct({
    seatId: RoomSeatId,
    targetHandle: Schema.String,
    contextGeneration: PositiveInt,
    status: Schema.Literals(["completed", "queued", "started"]),
    runId: Schema.NullOr(Schema.String),
    contextMode: Schema.Literals(["handoff", "clean"]),
    seq: PositiveInt,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Hand off room seat")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomWorkflowTool = Tool.make("t3_room_workflow", {
  description:
    "Bridge a project room to durable T3 workflows (start idempotently, inspect/list read-only even when paused, pause/resume/cancel, project concise progress, or resolve a seat handle into workflow step launch options).",
  parameters: Schema.Struct({
    action: Schema.Literals([
      "start",
      "get",
      "list",
      "pause",
      "resume",
      "cancel",
      "project",
      "resolve_seat",
    ]),
    workflow: Schema.optional(TrimmedNonEmptyString),
    input: Schema.optional(Schema.Json),
    idempotencyKey: Schema.optional(TrimmedNonEmptyString),
    version: Schema.optional(PositiveInt),
    runId: Schema.optional(TrimmedNonEmptyString),
    reason: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String),
    limit: Schema.optional(PositiveInt),
    targetHandle: Schema.optional(RoomHandle),
    executionMode: Schema.optional(Schema.Literals(["clean", "seat_thread"])),
    artifactRefs: Schema.optional(Schema.Array(ProjectRoomArtifactRef)),
  }),
  success: Schema.Struct({
    action: Schema.String,
    roomId: RoomId,
    data: Schema.Json,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Room workflow bridge")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomPeerBindTool = Tool.make("t3_room_peer_bind", {
  description: "Internal peer RPC: register, activate/deactivate, or remove a remote seat binding.",
  parameters: Schema.Struct({
    action: Schema.Literals(["bind", "set_active", "unbind"]),
    threadId: ThreadId,
    ownerEnvironmentId: Schema.optional(EnvironmentId),
    roomId: Schema.optional(RoomId),
    seatId: Schema.optional(RoomSeatId),
    role: Schema.optional(RoomSeatRole),
    handle: Schema.optional(RoomHandle),
    leadHandle: Schema.optional(Schema.String),
    isActive: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    ok: Schema.Boolean,
    bound: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Bind remote room seat")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

export const RoomPeerSeatStateResult = Schema.Struct({
  activity: Schema.optional(ProjectRoomSeatActivity),
  milestones: Schema.optional(
    Schema.Array(
      Schema.Struct({
        runId: RunId,
        phase: Schema.Literals(["started", "completed", "failed", "stopped", "settled"]),
      }),
    ),
  ),
  runStatus: Schema.optional(Schema.String),
  threadId: ThreadId,
  activeProviderThreadId: Schema.NullOr(Schema.String),
  pendingRequests: Schema.Array(
    Schema.Struct({
      requestId: Schema.String,
      kind: Schema.Literals(["approval", "user_input"]),
      title: Schema.String,
    }),
  ),
  contextUsage: Schema.NullOr(
    Schema.Struct({
      providerThreadId: Schema.String,
      turnOrdinal: Schema.NullOr(NonNegativeInt),
      usedTokens: Schema.NullOr(NonNegativeInt),
      maxTokens: Schema.NullOr(PositiveInt),
    }),
  ),
  completedRuns: Schema.Array(
    Schema.Struct({
      runId: RunId,
      status: RoomRunStatus,
      completedAt: Schema.NullOr(IsoDateTime),
    }),
  ),
  trackedRun: Schema.NullOr(
    Schema.Struct({
      runId: RunId,
      status: Schema.String,
      providerThreadId: Schema.NullOr(Schema.String),
    }),
  ),
});
export type RoomPeerSeatStateResult = typeof RoomPeerSeatStateResult.Type;

const RoomPeerSeatStateTool = Tool.make("t3_room_peer_seat_state", {
  description:
    "Internal peer RPC: read live approvals, active context usage, and completed runs for a remote room seat.",
  parameters: Schema.Struct({
    threadId: ThreadId,
    afterCompletedAt: Schema.optional(IsoDateTime),
    limit: Schema.optional(PositiveInt),
    trackedRunId: Schema.optional(RunId),
    clientRequestId: Schema.optional(Schema.String),
  }),
  success: RoomPeerSeatStateResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Read remote room seat state")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

export const RoomToolkit = Toolkit.make(
  RoomManageTool,
  RoomReadTool,
  RoomPostTool,
  RoomFeedLeadTool,
  RoomSendSeatTool,
  RoomHandoffSeatTool,
  RoomWorkflowTool,
  RoomPeerBindTool,
  RoomPeerSeatStateTool,
);
